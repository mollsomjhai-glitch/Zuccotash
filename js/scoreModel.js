/*
 * scoreModel.js
 * A tiny, shared "simple score" representation plus a MusicXML writer.
 * Everything imported (MIDI, .mscz) is normalised into this shape and then
 * serialised as MusicXML so the notation renderer and the player agree.
 *
 * simpleScore = {
 *   title, composer, tempo, keyFifths,
 *   time: { beats, beatType },
 *   tracks: [{ id: 'R'|'L', clef: 'G'|'F', notes: [{ startQ, durQ, midi, vel }] }]
 * }
 * Positions and durations are in quarter notes.
 */

const ESC = (s) =>
  String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/* A sixteenth note is the smallest unit we notate: divisions = 4 per quarter. */
const DIVISIONS = 4;
const SIXTEENTHS_PER_QUARTER = 4;

/* duration in sixteenths -> [type name, dots] */
const DURATION_TABLE = [
  [64, "long"],
  [48, "breve", 1],
  [32, "breve"],
  [24, "whole", 1],
  [16, "whole"],
  [12, "half", 1],
  [8, "half"],
  [6, "quarter", 1],
  [4, "quarter"],
  [3, "eighth", 1],
  [2, "eighth"],
  [1, "16th"],
];
const TYPE_TO_DIVISIONS = {
  long: 64,
  breve: 32,
  whole: 16,
  half: 8,
  quarter: 4,
  eighth: 2,
  "16th": 1,
  "32nd": 0.5,
  "64th": 0.25,
};

/* Split an arbitrary sixteenth count into notatable pieces. */
function splitDuration(d) {
  const out = [];
  let left = d;
  let guard = 0;
  while (left > 0.001 && guard++ < 64) {
    let chosen = null;
    for (const entry of DURATION_TABLE) {
      if (entry[0] <= left + 1e-6) {
        chosen = entry;
        break;
      }
    }
    if (!chosen) {
      /* leftover smaller than a sixteenth: fold into the previous piece */
      if (out.length) out[out.length - 1].dur += left;
      break;
    }
    out.push({ dur: chosen[0], type: chosen[1], dots: chosen[2] || 0 });
    left -= chosen[0];
  }
  if (!out.length) out.push({ dur: 1, type: "16th", dots: 0 });
  return out;
}

const STEP_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_ORDER = [
  ["F", 1], ["C", 1], ["G", 1], ["D", 1], ["A", 1], ["E", 1], ["B", 1],
];
const FLAT_ORDER = [
  ["B", -1], ["E", -1], ["A", -1], ["D", -1], ["G", -1], ["C", -1], ["F", -1],
];

/* Choose a spelled pitch for a MIDI number given the key signature. */
export function spellPitch(midi, fifths = 0) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const base = [
    { step: "C", alter: 0 },
    { step: "C", alter: 1 },
    { step: "D", alter: 0 },
    { step: "E", alter: -1 },
    { step: "E", alter: 0 },
    { step: "F", alter: 0 },
    { step: "F", alter: 1 },
    { step: "G", alter: 0 },
    { step: "A", alter: -1 },
    { step: "A", alter: 0 },
    { step: "B", alter: -1 },
    { step: "B", alter: 0 },
  ][pc];
  if (!fifths) return { ...base, octave };
  const keyAcc = {};
  const order = fifths > 0 ? SHARP_ORDER : FLAT_ORDER;
  for (let i = 0; i < Math.min(Math.abs(fifths), 7); i++) {
    keyAcc[order[i][0]] = (keyAcc[order[i][0]] || 0) + order[i][1];
  }
  const naturalOf = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  /* prefer an accidental that agrees with the key signature */
  for (const alter of fifths > 0 ? [1, -1, 0] : [-1, 1, 0]) {
    for (const step of ["C", "D", "E", "F", "G", "A", "B"]) {
      const semis = naturalOf[step] + alter;
      if (semis === pc) {
        const keyAlter = keyAcc[step] || 0;
        if (keyAlter === alter || alter === 0) return { step, alter, octave };
      }
    }
  }
  return { ...base, octave };
}

const pitchToMidi = (step, octave, alter = 0) =>
  (Number(octave) + 1) * 12 + STEP_SEMITONES[step] + Number(alter || 0);

/* ---------- barline-aware splitting ---------- */

function measureLengthSixteenths(time) {
  const { beats, beatType } = time;
  return (beats * 16) / beatType;
}

/**
 * Split notes into per-measure segments, adding tie start/stop flags where a
 * note crosses a barline. Returns an array indexed by measure.
 */
function segmentNotes(notes, measureLen16, totalMeasures) {
  const measures = [];
  for (let i = 0; i < totalMeasures; i++) measures.push([]);

  for (const n of notes) {
    let start = Math.max(0, Math.round(n.startQ * SIXTEENTHS_PER_QUARTER));
    let dur = Math.max(1, Math.round(n.durQ * SIXTEENTHS_PER_QUARTER));
    let end = start + dur;
    let guard = 0;
    let first = true;
    while (start < end && guard++ < 1000) {
      const m = Math.floor(start / measureLen16);
      if (m >= totalMeasures) break;
      const mStart = m * measureLen16;
      const mEnd = mStart + measureLen16;
      const segEnd = Math.min(end, mEnd);
      const seg = {
        start: start - mStart,
        dur: segEnd - start,
        midi: n.midi,
        vel: n.vel,
        tieStop: !first,
        tieStart: segEnd < end,
      };
      measures[m].push(seg);
      first = false;
      start = segEnd;
    }
  }

  for (const m of measures) m.sort((a, b) => a.start - b.start || a.midi - b.midi);
  return measures;
}

/* ---------- MusicXML serialisation ---------- */

function noteXml(seg, index, opts) {
  const { fifths, staffNo, voice, tieStop, tieStart } = opts;
  const sp = spellPitch(seg.midi, fifths);
  const pieces = splitDuration(seg.dur);
  const out = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    const isFirst = i === 0;
    const isLast = i === pieces.length - 1;
    const tiesStart = tieStart || !isLast;
    const tiesStop = tieStop || !isFirst;
    const isChord = index > 0 && isFirst;
    let xml = "<note>";
    if (isChord) xml += "<chord/>";
    xml += `<pitch><step>${sp.step}</step>`;
    if (sp.alter) xml += `<alter>${sp.alter}</alter>`;
    xml += `<octave>${sp.octave}</octave></pitch>`;
    xml += `<duration>${Math.round(p.dur * DIVISIONS / SIXTEENTHS_PER_QUARTER)}</duration>`;
    if (tiesStop) xml += '<tie type="stop"/>';
    if (tiesStart) xml += '<tie type="start"/>';
    xml += `<voice>${voice}</voice><type>${p.type}</type>`;
    for (let d = 0; d < (p.dots || 0); d++) xml += "<dot/>";
    if (tiesStop || tiesStart) {
      xml += "<notations>";
      if (tiesStop) xml += '<tied type="stop"/>';
      if (tiesStart) xml += '<tied type="start"/>';
      xml += "</notations>";
    }
    xml += `<staff>${staffNo}</staff></note>`;
    out.push(xml);
  }
  return out.join("");
}

function restXml(dur16, staffNo, voice, divScale) {
  const pieces = splitDuration(dur16);
  return pieces
    .map(
      (p) =>
        `<note><rest/><duration>${Math.round(
          (p.dur * DIVISIONS) / SIXTEENTHS_PER_QUARTER
        )}</duration><voice>${voice}</voice><type>${p.type}</type>${"<dot/>".repeat(
          p.dots || 0
        )}<staff>${staffNo}</staff></note>`
    )
    .join("");
}

/**
 * Serialise a simple score to a MusicXML partwise document.
 */
export function buildMusicXml(score) {
  const time = score.time || { beats: 4, beatType: 4 };
  const fifths = score.keyFifths || 0;
  const tempo = score.tempo || 100;
  const measureLen16 = measureLengthSixteenths(time);
  const tracks = score.tracks.filter((t) => t.notes && t.notes.length);

  if (!tracks.length) throw new Error("The score contains no notes.");

  const lastEnd = Math.max(
    ...tracks.map((t) =>
      Math.max(...t.notes.map((n) => n.startQ + n.durQ))
    )
  );
  let totalMeasures = Math.max(
    1,
    Math.ceil((lastEnd * SIXTEENTHS_PER_QUARTER) / measureLen16)
  );
  totalMeasures = Math.min(totalMeasures, 1200);

  const segmented = tracks.map((t) => ({
    track: t,
    measures: segmentNotes(t.notes, measureLen16, totalMeasures),
  }));

  const parts = tracks.map((t, i) => ({
    id: t.id || (i === 0 ? "R" : "L"),
    clef: t.clef || (i === 0 ? "G" : "F"),
    staff: i + 1,
    voice: i === 0 ? 1 : 5,
  }));

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml +=
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n';
  xml += '<score-partwise version="3.1">\n';
  xml += `<work><work-title>${ESC(score.title || "Untitled")}</work-title></work>\n`;
  xml += "<identification>";
  if (score.composer) xml += `<creator type="composer">${ESC(score.composer)}</creator>`;
  xml += "<encoding><software>Cadenza</software></encoding></identification>\n";
  xml += "<part-list><score-part id=\"P1\"><part-name>Piano</part-name>";
  xml += '<score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument>';
  xml +=
    '<midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument>';
  xml += "</score-part></part-list>\n";
  xml += '<part id="P1">\n';

  for (let m = 0; m < totalMeasures; m++) {
    xml += `<measure number="${m + 1}">`;
    if (m === 0) {
      xml += "<attributes>";
      xml += `<divisions>${DIVISIONS}</divisions>`;
      xml += `<key><fifths>${fifths}</fifths></key>`;
      xml += `<time><beats>${time.beats}</beats><beat-type>${time.beatType}</beat-type></time>`;
      xml += `<staves>${parts.length}</staves>`;
      parts.forEach((p) => {
        xml += `<clef number="${p.staff}"><sign>${p.clef}</sign><line>${
          p.clef === "G" ? 2 : 4
        }</line></clef>`;
      });
      xml += "</attributes>";
      xml +=
        '<direction placement="above"><direction-type><metronome>' +
        `<beat-unit>quarter</beat-unit><per-minute>${Math.round(tempo)}</per-minute>` +
        `</metronome></direction-type><sound tempo="${Math.round(tempo)}"/></direction>`;
    }

    segmented.forEach((s, ti) => {
      const p = parts[ti];
      if (ti > 0) xml += `<backup><duration>${Math.round(measureLen16 * DIVISIONS / SIXTEENTHS_PER_QUARTER)}</duration></backup>`;

      const segs = s.measures[m] || [];
      let cursor = 0;
      let i = 0;
      let wroteAnything = false;
      while (i < segs.length) {
        const start = segs[i].start;
        if (start > cursor) {
          xml += restXml(start - cursor, p.staff, p.voice);
          cursor = start;
        }
        /* collect chord members */
        const group = [];
        while (i < segs.length && segs[i].start === start) {
          group.push(segs[i]);
          i++;
        }
        const maxDur = Math.max(...group.map((g) => g.dur));
        group.forEach((g, gi) => {
          xml += noteXml(g, gi, {
            fifths,
            staffNo: p.staff,
            voice: p.voice,
            tieStop: g.tieStop,
            tieStart: g.tieStart,
          });
        });
        cursor = start + maxDur;
        wroteAnything = true;
      }
      if (cursor < measureLen16 || !wroteAnything) {
        xml += restXml(measureLen16 - cursor, p.staff, p.voice);
      }
    });

    xml += "</measure>\n";
  }

  xml += "</part></score-partwise>";
  return xml;
}

export { pitchToMidi, measureLengthSixteenths, TYPE_TO_DIVISIONS };
