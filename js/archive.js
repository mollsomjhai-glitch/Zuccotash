/*
 * archive.js — unpack .mxl (compressed MusicXML) and .mscz (MuseScore)
 * containers and convert MuseScore's .mscx XML into a simple score.
 */

import { pitchToMidi } from "./scoreModel.js";

const decoder = new TextDecoder("utf-8");

function unzip(buffer) {
  const fflate = window.fflate;
  if (!fflate) throw new Error("Archive support failed to load.");
  return fflate.unzipSync(new Uint8Array(buffer));
}

export function extractMusicXmlFromMxl(buffer) {
  const files = unzip(buffer);
  const names = Object.keys(files);

  /* META-INF/container.xml points at the real score */
  const container = names.find((n) => /META-INF\/container\.xml$/i.test(n));
  if (container) {
    try {
      const doc = new DOMParser().parseFromString(
        decoder.decode(files[container]),
        "application/xml"
      );
      const root = doc.querySelector("rootfile");
      const full = root && root.getAttribute("full-path");
      if (full && files[full]) return decoder.decode(files[full]);
      const alt = names.find((n) => n.endsWith(full || "___none___"));
      if (alt) return decoder.decode(files[alt]);
    } catch (e) {
      /* fall through to a scan */
    }
  }
  const direct = names.find((n) => /\.(musicxml|xml)$/i.test(n) && !/META-INF/i.test(n));
  if (direct) return decoder.decode(files[direct]);
  throw new Error("No MusicXML found inside the .mxl archive.");
}

/* ---------------- MuseScore ---------------- */

const DURATION_SIXTEENTHS = {
  longa: 64,
  breve: 32,
  whole: 16,
  half: 8,
  quarter: 4,
  eighth: 2,
  "16th": 1,
  "32nd": 0.5,
  "64th": 0.25,
  "128th": 0.125,
  measure: 0,
};

function childText(el, tag) {
  const c = el.querySelector(tag);
  return c ? c.textContent.trim() : null;
}

/**
 * Read a MuseScore .mscx document. Supports the common run of notation:
 * pitches, chords, rests, durations (with dots), time/key signatures,
 * repeat-free measures and basic tuplets.
 */
export function parseMscx(xmlText, fallbackTitle) {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  const parseError = doc.querySelector("parsererror");
  if (parseError) throw new Error("The MuseScore file could not be parsed.");

  const scoreEl = doc.querySelector("Score") || doc.documentElement;
  const staffEls = Array.from(scoreEl.querySelectorAll("Staff")).filter(
    (s) => s.querySelector("Measure")
  );
  if (!staffEls.length) throw new Error("No staves found in this MuseScore file.");

  /* meta */
  let title = fallbackTitle || "MuseScore import";
  const metaTitle = scoreEl.querySelector("metaTag[name='workTitle']");
  if (metaTitle) title = metaTitle.textContent.trim() || title;
  const t = scoreEl.querySelector("metaTag[name='movementTitle']");
  if (t && t.textContent.trim()) title = t.textContent.trim();
  const composerEl = scoreEl.querySelector("metaTag[name='composer']");
  const composer = composerEl ? composerEl.textContent.trim() : "";

  /* tempo: MuseScore stores quarter-notes per second */
  let bpm = 0;
  const tempoEl = scoreEl.querySelector("Tempo tempo");
  if (tempoEl) {
    const v = parseFloat(tempoEl.textContent);
    if (v > 0) bpm = v * 60;
  }

  let time = { beats: 4, beatType: 4 };
  const ts = scoreEl.querySelector("TimeSig");
  if (ts) {
    const n = parseInt(childText(ts, "sigN") || "4", 10);
    const d = parseInt(childText(ts, "sigD") || "4", 10);
    if (n > 0 && d > 0) time = { beats: n, beatType: d };
  }

  let keyFifths = 0;
  const ks = scoreEl.querySelector("KeySig accidental");
  if (ks) keyFifths = parseInt(ks.textContent, 10) || 0;

  const measureLen16 = (time.beats * 16) / time.beatType;

  const tracks = [];

  staffEls.slice(0, 2).forEach((staffEl, staffIndex) => {
    const notes = [];
    const measures = Array.from(staffEl.querySelectorAll("Measure"));

    measures.forEach((measureEl, mIndex) => {
      const voices = Array.from(measureEl.children).filter(
        (c) => c.tagName === "voice"
      );
      const voiceEls = voices.length ? voices : [measureEl];

      voiceEls.forEach((voiceEl) => {
        let cursor = 0; /* sixteenths within the measure */
        Array.from(voiceEl.children).forEach((el) => {
          if (el.tagName === "Chord") {
            const dType = childText(el, "durationType") || "quarter";
            let dur = DURATION_SIXTEENTHS[dType] ?? 4;
            if (dType === "measure") dur = measureLen16;
            const dots = parseInt(childText(el, "dots") || "0", 10);
            if (dots === 1) dur *= 1.5;
            else if (dots === 2) dur *= 1.75;
            else if (dots === 3) dur *= 1.875;

            /* tuplets: scale by normal/actual */
            const actual = parseFloat(childText(el, "actualNotes") || "0");
            const normal = parseFloat(childText(el, "normalNotes") || "0");
            if (actual > 0 && normal > 0) dur *= normal / actual;

            const pitchEls = Array.from(el.querySelectorAll("Note > pitch"));
            const pcs = pitchEls
              .map((p) => parseInt(p.textContent, 10))
              .filter((n) => !Number.isNaN(n));

            /* fall back to step/octave/alter when pitch is absent */
            if (!pcs.length) {
              Array.from(el.querySelectorAll("Note")).forEach((nEl) => {
                const step = childText(nEl, "step");
                const oct = childText(nEl, "octave");
                const alter = childText(nEl, "alter");
                if (step && oct)
                  pcs.push(pitchToMidi(step, parseInt(oct, 10), parseFloat(alter || "0")));
              });
            }

            const startQ = (mIndex * measureLen16 + cursor) / 4;
            for (const midi of pcs) {
              if (midi >= 0 && midi <= 127) {
                notes.push({
                  startQ,
                  durQ: Math.max(0.25, dur / 4),
                  midi,
                  vel: 0.78,
                });
              }
            }
            cursor += dur;
          } else if (el.tagName === "Rest") {
            const dType = childText(el, "durationType") || "quarter";
            let dur = DURATION_SIXTEENTHS[dType] ?? 4;
            if (dType === "measure") dur = measureLen16 - cursor;
            const dots = parseInt(childText(el, "dots") || "0", 10);
            if (dots === 1) dur *= 1.5;
            cursor += dur;
          } else if (el.tagName === "Tempo") {
            const v = parseFloat(el.textContent);
            if (v > 0 && v < 20) bpm = bpm || v * 60;
          }
        });
      });
    });

    if (notes.length) {
      tracks.push({
        id: staffIndex === 0 ? "R" : "L",
        clef: staffIndex === 0 ? "G" : "F",
        notes,
      });
    }
  });

  if (!tracks.length) throw new Error("No notes found in this MuseScore file.");

  return {
    title,
    composer,
    tempo: Math.round(bpm || 100),
    time,
    keyFifths,
    tracks,
  };
}

export function extractMscxFromMscz(buffer) {
  const files = unzip(buffer);
  const names = Object.keys(files);
  const mscx = names.find((n) => /\.mscx$/i.test(n));
  if (!mscx) {
    throw new Error("This .mscz does not contain a MuseScore score.");
  }
  return { xml: decoder.decode(files[mscx]), name: mscx };
}
