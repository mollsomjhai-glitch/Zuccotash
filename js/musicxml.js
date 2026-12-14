/*
 * musicxml.js — turns a MusicXML document into the performance model the
 * player and the hand renderer work from. Positions stay in quarter notes;
 * seconds are derived later from the tempo map.
 */

const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function directChildren(el, tag) {
  const out = [];
  for (const c of el.children) if (c.tagName === tag) out.push(c);
  return out;
}

function firstChild(el, tag) {
  for (const c of el.children) if (c.tagName === tag) return c;
  return null;
}

function textOf(el, tag) {
  const c = firstChild(el, tag);
  return c ? c.textContent.trim() : null;
}

export function parseMusicXml(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("That MusicXML file is not well formed.");
  }
  const root = doc.documentElement;
  if (root.tagName !== "score-partwise") {
    throw new Error("Only partwise MusicXML is supported.");
  }

  const title =
    doc.querySelector("work > work-title")?.textContent?.trim() ||
    doc.querySelector("movement-title")?.textContent?.trim() ||
    doc.querySelector("work-title")?.textContent?.trim() ||
    "Untitled score";
  const composerEl = doc.querySelector('identification creator[type="composer"]');
  const composer = composerEl ? composerEl.textContent.trim() : "";

  const parts = Array.from(root.children).filter((c) => c.tagName === "part");
  if (!parts.length) throw new Error("This score has no parts.");

  const collected = []; /* {hand, notes, avgPitch} */
  const tempoMap = [{ q: 0, bpm: 0 }];
  let time = { beats: 4, beatType: 4 };
  let keyFifths = 0;
  let maxMeasures = 0;

  parts.forEach((part, partIndex) => {
    const measures = directChildren(part, "measure");
    maxMeasures = Math.max(maxMeasures, measures.length);
    let divisions = 1;
    let measureStartQ = 0;
    let staffCount = 1;
    const staffNotes = new Map(); /* staff -> notes */
    const merge = new Map(); /* ties can cross barlines, so this outlives a measure */

    const pushNote = (staff, note) => {
      if (!staffNotes.has(staff)) staffNotes.set(staff, []);
      staffNotes.get(staff).push(note);
    };

    for (const measure of measures) {
      let cursor = 0;
      let maxCursor = 0;
      let lastStart = 0;

      const children = Array.from(measure.children);
      for (const el of children) {
        if (el.tagName === "attributes") {
          const d = textOf(el, "divisions");
          if (d) divisions = parseFloat(d) || 1;
          const timeEl = firstChild(el, "time");
          if (timeEl) {
            const b = parseInt(textOf(timeEl, "beats") || "4", 10);
            const bt = parseInt(textOf(timeEl, "beat-type") || "4", 10);
            if (b > 0 && bt > 0) time = { beats: b, beatType: bt };
          }
          const keyEl = firstChild(el, "key");
          if (keyEl) {
            const f = textOf(keyEl, "fifths");
            if (f !== null) keyFifths = parseInt(f, 10) || 0;
          }
          const st = textOf(el, "staves");
          if (st) staffCount = Math.max(staffCount, parseInt(st, 10) || 1);
        } else if (el.tagName === "backup") {
          cursor -= parseFloat(textOf(el, "duration") || "0");
          maxCursor = Math.max(maxCursor, cursor);
        } else if (el.tagName === "forward") {
          cursor += parseFloat(textOf(el, "duration") || "0");
          maxCursor = Math.max(maxCursor, cursor);
        } else if (el.tagName === "note") {
          const isGrace = !!firstChild(el, "grace");
          const durDiv = parseFloat(textOf(el, "duration") || "0");
          const isChord = !!firstChild(el, "chord");
          const startDiv = isChord ? lastStart : cursor;
          if (!isChord) lastStart = startDiv;
          if (!isGrace && !isChord) cursor += durDiv;
          maxCursor = Math.max(maxCursor, cursor, startDiv + (isGrace ? 0 : durDiv));

          if (isGrace) continue;

          const rest = !!firstChild(el, "rest");
          if (!rest) {
            const pitchEl = firstChild(el, "pitch");
            let midi = null;
            if (pitchEl) {
              const step = textOf(pitchEl, "step");
              const oct = parseInt(textOf(pitchEl, "octave") || "4", 10);
              const alter = parseFloat(textOf(pitchEl, "alter") || "0");
              if (step && STEP[step] != null) {
                midi = (oct + 1) * 12 + STEP[step] + alter;
              }
            } else if (firstChild(el, "unpitched")) {
              midi = null;
            }
            if (midi != null && midi >= 0 && midi <= 127) {
              const staff = parseInt(textOf(el, "staff") || "1", 10) || 1;
              const voice = textOf(el, "voice") || "1";
              const ties = directChildren(el, "tie");
              const isStop = ties.some((t) => t.getAttribute("type") === "stop");
              const isStart = ties.some((t) => t.getAttribute("type") === "start");
              const startQ = (measureStartQ * divisions + startDiv) / divisions;
              const durQ = durDiv / divisions;

              const key = `${staff}|${midi}|${voice}`;
              const prev = merge.get(key);
              if (isStop && prev && Math.abs(prev.endQ - startQ) < 1e-4) {
                prev.note.durQ += durQ;
                prev.endQ = startQ + durQ;
              } else {
                const note = { midi, startQ, durQ, vel: 0.78, voice };
                pushNote(staff, note);
                merge.set(key, { note, endQ: startQ + durQ });
              }
            }
          }
        }

        /* tempo markings anywhere in the measure */
        const sounds = el.tagName === "sound" ? [el] : Array.from(el.getElementsByTagName("sound"));
        for (const s of sounds) {
          const tv = parseFloat(s.getAttribute("tempo") || "0");
          if (tv > 0) {
            const q = measureStartQ + cursor / divisions;
            tempoMap.push({ q: Math.max(0, q), bpm: tv });
          }
        }
        if (el.tagName === "direction") {
          const pm = el.querySelector("per-minute");
          if (pm) {
            const tv = parseFloat(pm.textContent);
            if (tv > 0) tempoMap.push({ q: measureStartQ + cursor / divisions, bpm: tv });
          }
        }
      }

      const measureLenQ = (maxCursor || divisions * 4) / divisions;
      measureStartQ += measureLenQ;
    }

    /* assign hands */
    const staves = [];
    staffNotes.forEach((notes, staff) => {
      if (!notes.length) return;
      const avg = notes.reduce((s, n) => s + n.midi, 0) / notes.length;
      staves.push({ staff, notes, avg, partIndex });
    });

    if (staves.length === 1 && parts.length === 1) {
      /* single staff score: keep everything on the right hand */
      collected.push({ hand: "R", notes: staves[0].notes, avg: staves[0].avg });
    } else if (staves.length === 1) {
      collected.push({ hand: null, notes: staves[0].notes, avg: staves[0].avg, partIndex });
    } else {
      staves.forEach((s, i) => {
        collected.push({
          hand: s.staff === 2 ? "L" : s.staff >= 3 ? (s.staff % 2 === 0 ? "L" : "R") : "R",
          notes: s.notes,
          avg: s.avg,
          partIndex,
        });
      });
    }
  });

  /* resolve unassigned single-staff parts by pitch: lower part = left hand */
  const unassigned = collected.filter((c) => !c.hand);
  if (unassigned.length && collected.length > 1) {
    const sorted = [...unassigned].sort((a, b) => a.avg - b.avg);
    sorted.forEach((c, i) => {
      c.hand = i === 0 ? "L" : "R";
    });
  } else if (unassigned.length) {
    unassigned.forEach((c) => (c.hand = "R"));
  }

  const notes = [];
  for (const c of collected) {
    for (const n of c.notes) {
      notes.push({ midi: n.midi, startQ: n.startQ, durQ: Math.max(0.05, n.durQ), hand: c.hand, vel: n.vel });
    }
  }
  notes.sort((a, b) => a.startQ - b.startQ || a.midi - b.midi);

  if (!notes.length) throw new Error("No notes found in this score.");

  const durationQ = notes.reduce((m, n) => Math.max(m, n.startQ + n.durQ), 0);

  tempoMap.sort((a, b) => a.q - b.q);
  const withBpm = tempoMap.filter((t) => t.bpm > 0);
  const tempo = withBpm.length ? withBpm[0].bpm : 100;

  return {
    title,
    composer,
    notes,
    durationQ,
    tempo,
    time,
    keyFifths,
    measureCount: maxMeasures,
    tempoMap: withBpm.length ? withBpm : [{ q: 0, bpm: tempo }],
  };
}

/** Convert a musical position in quarter notes to seconds. */
export function buildTimeMap(tempoMap) {
  const points = [{ q: 0, bpm: 100, sec: 0 }];
  const sorted = [...tempoMap].sort((a, b) => a.q - b.q);
  let sec = 0;
  let prevQ = 0;
  let bpm = sorted.length ? sorted[0].bpm : 100;

  const merged = [];
  for (const p of sorted) {
    if (!merged.length || Math.abs(p.q - merged[merged.length - 1].q) > 1e-6) merged.push({ ...p });
  }
  if (!merged.length || merged[0].q > 0) merged.unshift({ q: 0, bpm });
  else merged[0].bpm = merged[0].bpm || bpm;

  const result = [];
  for (let i = 0; i < merged.length; i++) {
    const p = merged[i];
    if (i > 0) {
      sec += ((p.q - prevQ) * 60) / merged[i - 1].bpm;
      prevQ = p.q;
    }
    result.push({ q: p.q, bpm: p.bpm, sec });
  }
  if (!result.length) result.push({ q: 0, bpm, sec: 0 });

  return {
    qToSec(q) {
      let seg = result[0];
      for (let i = 0; i < result.length; i++) {
        if (result[i].q <= q + 1e-9) seg = result[i];
        else break;
      }
      return seg.sec + ((q - seg.q) * 60) / seg.bpm;
    },
    secToQ(sec) {
      let seg = result[0];
      for (let i = 0; i < result.length; i++) {
        if (result[i].sec <= sec + 1e-9) seg = result[i];
        else break;
      }
      return seg.q + ((sec - seg.sec) * seg.bpm) / 60;
    },
    points: result,
  };
}
