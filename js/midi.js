/*
 * midi.js — reads a Standard MIDI File into a simple score.
 * No dependencies; handles running status, tempo map, time signature and
 * note pairing across tracks.
 */

function readVarLen(view, state) {
  let value = 0;
  let byte;
  do {
    byte = view.getUint8(state.pos++);
    value = (value << 7) | (byte & 0x7f);
  } while (byte & 0x80 && state.pos < view.byteLength);
  return value;
}

function readString(view, pos, len) {
  let s = "";
  for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(pos + i));
  return s;
}

export function parseMidi(buffer) {
  const view = new DataView(buffer);
  let pos = 0;

  if (readString(view, 0, 4) !== "MThd") throw new Error("Not a MIDI file.");
  const headerLen = view.getUint32(4);
  const format = view.getUint16(8);
  const trackCount = view.getUint16(10);
  let division = view.getUint16(12);
  if (division & 0x8000) division = 480;
  pos = 8 + headerLen;

  const tracks = [];
  const tempoEvents = [];
  const timeSigs = [];
  let keyFifths = 0;

  for (let t = 0; t < trackCount && pos + 8 <= view.byteLength; t++) {
    const id = readString(view, pos, 4);
    const len = view.getUint32(pos + 4);
    const chunkStart = pos + 8;
    const chunkEnd = Math.min(chunkStart + len, view.byteLength);
    pos = chunkEnd;
    if (id !== "MTrk") {
      t--;
      continue;
    }

    const state = { pos: chunkStart };
    let tick = 0;
    let running = 0;
    const track = { name: "", notes: [], channels: new Set() };

    while (state.pos < chunkEnd) {
      tick += readVarLen(view, state);
      if (state.pos >= chunkEnd) break;
      let status = view.getUint8(state.pos);

      if (status & 0x80) {
        state.pos++;
        if (status < 0xf0) running = status;
      } else {
        status = running;
      }

      if (status === 0xff) {
        const type = view.getUint8(state.pos++);
        const mlen = readVarLen(view, state);
        const dataPos = state.pos;
        if (type === 0x51 && mlen === 3) {
          const usPerQuarter =
            (view.getUint8(dataPos) << 16) |
            (view.getUint8(dataPos + 1) << 8) |
            view.getUint8(dataPos + 2);
          tempoEvents.push({ tick, bpm: 60000000 / usPerQuarter });
        } else if (type === 0x58 && mlen >= 2) {
          timeSigs.push({
            tick,
            beats: view.getUint8(dataPos),
            beatType: 2 ** view.getUint8(dataPos + 1),
          });
        } else if (type === 0x59 && mlen >= 1) {
          keyFifths = (view.getInt8(dataPos) << 24) >> 24;
        } else if (type === 0x03) {
          track.name = readString(view, dataPos, mlen).trim() || track.name;
        }
        state.pos = dataPos + mlen;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const slen = readVarLen(view, state);
        state.pos += slen;
        continue;
      }

      const command = status & 0xf0;
      const channel = status & 0x0f;

      if (command === 0x90 || command === 0x80) {
        const note = view.getUint8(state.pos++);
        const vel = view.getUint8(state.pos++);
        track.channels.add(channel);
        if (command === 0x90 && vel > 0) {
          track.notes.push({ tick, note, vel, channel, endTick: null });
        } else {
          /* close the oldest open note of this pitch */
          for (const n of track.notes) {
            if (n.note === note && n.endTick === null && n.channel === channel) {
              n.endTick = tick;
              break;
            }
          }
        }
      } else if (command === 0xc0 || command === 0xd0) {
        state.pos += 1;
      } else if (command === 0xa0 || command === 0xb0 || command === 0xe0) {
        state.pos += 2;
      } else {
        state.pos += 1;
      }
    }

    track.notes = track.notes.filter((n) => n.endTick !== null && n.endTick > n.tick);
    tracks.push(track);
  }

  /* close dangling notes */
  const tickPerQuarter = division || 480;

  tempoEvents.sort((a, b) => a.tick - b.tick);
  const bpm = tempoEvents.length ? tempoEvents[0].bpm : 120;
  const time = timeSigs.length
    ? { beats: timeSigs[0].beats, beatType: timeSigs[0].beatType }
    : { beats: 4, beatType: 4 };

  const noteTracks = tracks.filter((t) => t.notes.length > 0);
  if (!noteTracks.length) throw new Error("No notes found in this MIDI file.");

  const avg = (t) => t.notes.reduce((s, n) => s + n.note, 0) / t.notes.length;

  let handOf;
  if (noteTracks.length >= 2) {
    const sorted = [...noteTracks].sort((a, b) => avg(a) - avg(b));
    const left = sorted[0];
    handOf = (track) => (track === left ? "L" : "R");
  } else {
    handOf = () => null; /* single track: split by pitch below */
  }

  const GRID = 0.25; /* sixteenth notes */
  const quantise = (q) => Math.max(0, Math.round(q / GRID) * GRID);

  const outTracks = {
    L: { id: "L", clef: "F", notes: [] },
    R: { id: "R", clef: "G", notes: [] },
  };

  let minPitch = 127;
  let maxPitch = 0;
  for (const tn of noteTracks) {
    const hand = handOf(tn);
    for (const n of tn.notes) {
      const startQ = quantise(n.tick / tickPerQuarter);
      const endQ = quantise(n.endTick / tickPerQuarter);
      const durQ = Math.max(GRID, endQ - startQ);
      const h = hand || (n.note < 60 ? "L" : "R");
      outTracks[h].notes.push({
        startQ,
        durQ,
        midi: n.note,
        vel: n.vel / 127,
      });
      minPitch = Math.min(minPitch, n.note);
      maxPitch = Math.max(maxPitch, n.note);
    }
  }

  const cleanTracks = ["R", "L"]
    .map((k) => outTracks[k])
    .filter((t) => t.notes.length);

  cleanTracks.forEach((t) => {
    /* trim overlaps so each staff stays notatable */
    t.notes.sort((a, b) => a.startQ - b.startQ || a.midi - b.midi);
    for (let i = 0; i < t.notes.length; i++) {
      const a = t.notes[i];
      for (let j = i + 1; j < t.notes.length; j++) {
        const b = t.notes[j];
        if (b.startQ >= a.startQ + a.durQ) break;
        if (b.midi === a.midi && b.startQ === a.startQ) {
          a.durQ = Math.max(a.durQ, b.durQ);
          b.durQ = 0;
        } else if (b.startQ < a.startQ + a.durQ) {
          a.durQ = Math.max(GRID, b.startQ - a.startQ);
        }
      }
    }
    t.notes = t.notes.filter((n) => n.durQ > 0);
  });

  const name =
    tracks.find((t) => t.name && !/^track|^tempo/i.test(t.name))?.name ||
    "Imported MIDI";

  /* use bass clef only when the left hand actually sits low */
  const hasL = cleanTracks.some((t) => t.id === "L");
  if (!hasL) cleanTracks.forEach((t) => (t.clef = "G"));

  return {
    title: name,
    composer: "",
    tempo: Math.round(bpm),
    time,
    keyFifths,
    tracks: cleanTracks,
    stats: { minPitch, maxPitch },
  };
}
