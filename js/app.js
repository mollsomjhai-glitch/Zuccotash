/*
 * app.js — wires the score, the sheet, the player and the hands together.
 */

import { buildMusicXml } from "./scoreModel.js";
import { parseMusicXml, buildTimeMap } from "./musicxml.js";
import { parseMidi } from "./midi.js";
import { parseMscx, extractMscxFromMscz, extractMusicXmlFromMxl } from "./archive.js";
import { StageView } from "./stage.js";
import { PianoAudio } from "./audio.js";
import { demoScore } from "./demo.js";

const $ = (id) => document.getElementById(id);

const KEY_NAMES = [
  "C♭", "G♭", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯",
];

const state = {
  score: null,
  timeMap: null,
  notes: [],
  duration: 0,
  maxDur: 1,
  playing: false,
  playhead: 0,
  rate: 1,
  hands: { L: true, R: true },
  osmd: null,
  cursorSteps: [],
  cursorIndex: 0,
  anchorCtx: 0,
  anchorSec: 0,
  schedIndex: 0,
  lastUiBucket: -1,
  lastCursorCheck: 0,
  hasScore: false,
};

const audio = new PianoAudio();
const stage = new StageView($("stageSvg"));

/* ---------- small utilities ---------- */

function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function toast(msg, ms = 3200) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("is-visible");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("is-visible"), ms);
}

function lowerBound(arr, sec) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].startSec < sec) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function setSheetStatus(text, kind) {
  $("sheetStatus").textContent = text;
  const dot = $("sheetDot");
  dot.classList.remove("is-ready", "is-error");
  if (kind) dot.classList.add(kind);
}

/* ---------- loading ---------- */

async function readFileAsText(file) {
  return await file.text();
}

async function readFileAsBuffer(file) {
  return await file.arrayBuffer();
}

function labelFor(name) {
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (ext === "mid" || ext === "midi") return "MIDI";
  if (ext === "mscz" || ext === "mscx") return "MuseScore";
  if (ext === "mxl") return "Compressed MusicXML";
  if (ext === "xml" || ext === "musicxml") return "MusicXML";
  return ext.toUpperCase();
}

async function loadFile(file) {
  const name = file.name || "score";
  const ext = (name.split(".").pop() || "").toLowerCase();
  setSheetStatus(`Reading ${name}…`);

  try {
    let xml = null;
    let scoreForXml = null;
    let title = name.replace(/\.[^.]+$/, "");

    if (ext === "mid" || ext === "midi") {
      const buf = await readFileAsBuffer(file);
      scoreForXml = parseMidi(buf);
      xml = buildMusicXml(scoreForXml);
    } else if (ext === "mscz") {
      const buf = await readFileAsBuffer(file);
      const packed = extractMscxFromMscz(buf);
      const simple = parseMscx(packed.xml, title);
      xml = buildMusicXml(simple);
    } else if (ext === "mscx") {
      const text = await readFileAsText(file);
      const simple = parseMscx(text, title);
      xml = buildMusicXml(simple);
    } else if (ext === "mxl") {
      const buf = await readFileAsBuffer(file);
      xml = extractMusicXmlFromMxl(buf);
    } else {
      xml = await readFileAsText(file);
    }

    await installScore(xml, { name, label: labelFor(name) });
  } catch (err) {
    console.error(err);
    setSheetStatus("Could not open that file", "is-error");
    toast(err && err.message ? err.message : "That file could not be read.");
  }
}

async function installScore(xml, opts = {}) {
  const perf = parseMusicXml(xml);
  const timeMap = buildTimeMap(perf.tempoMap);

  const notes = perf.notes.map((n) => ({
    midi: n.midi,
    hand: n.hand,
    startQ: n.startQ,
    durQ: n.durQ,
    vel: n.vel,
    startSec: timeMap.qToSec(n.startQ),
    durSec: Math.max(0.05, timeMap.qToSec(n.startQ + n.durQ) - timeMap.qToSec(n.startQ)),
  }));
  notes.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);

  state.score = perf;
  state.timeMap = timeMap;
  state.notes = notes;
  state.maxDur = notes.reduce((m, n) => Math.max(m, n.durSec), 1);
  state.duration = Math.max(0.5, timeMap.qToSec(perf.durationQ));
  state.playhead = 0;
  state.playing = false;
  state.schedIndex = 0;
  state.hasScore = true;
  state.cursorIndex = 0;
  updatePlayButton();

  /* header + labels */
  $("pieceTitle").textContent = perf.title || opts.name || "Untitled";
  const keyName = KEY_NAMES[Math.max(-7, Math.min(7, perf.keyFifths || 0)) + 7];
  const sig = `${keyName} · ${perf.time.beats}/${perf.time.beatType}`;
  $("pieceMeta").textContent = `${opts.label || "Score"} · ${perf.measureCount} bars · ${sig}`;
  $("sheetSignature").textContent = sig;
  $("timeTotal").textContent = fmtTime(state.duration);
  $("timeNow").textContent = "0:00";
  setSheetStatus(`${opts.label || "Score"} loaded · ${notes.length} notes`, "is-ready");

  $("emptyState").classList.remove("is-visible");

  await renderSheet(xml);
  resetTransportUi();
}

async function renderSheet(xml) {
  const host = $("osmd");
  host.innerHTML = "";
  state.osmd = null;
  state.cursorSteps = [];
  state.cursorIndex = 0;

  const OSMD = window.opensheetmusicdisplay?.OpenSheetMusicDisplay;
  if (!OSMD) {
    setSheetStatus("Notation renderer unavailable", "is-error");
    return;
  }

  try {
    const osmd = new OSMD(host, {
      backend: "svg",
      autoResize: true,
      drawTitle: false,
      drawSubtitle: false,
      drawComposer: false,
      drawLyricist: false,
      drawPartNames: false,
      drawMeasureNumbers: false,
      drawFingerings: false,
      drawingParameters: "compacttight",
    });
    await osmd.load(xml);
    osmd.render();
    state.osmd = osmd;

    try {
      if (osmd.cursor) {
        osmd.cursor.show();
        osmd.cursor.reset();
      }
    } catch (e) {
      /* cursor is a nicety */
    }
    state.cursorSteps = buildCursorSteps(osmd);
    styleCursor(osmd);
  } catch (err) {
    console.error("Notation failed", err);
    setSheetStatus("Notation could not be rendered", "is-error");
  }
}

function styleCursor(osmd) {
  /* OSMD draws its playback cursor as an <img> with a green glyph. Repaint it
     in the app's brass accent so it sits inside the warm palette. */
  try {
    const root = document.getElementById("osmd") || document;
    root.querySelectorAll('img[id^="cursorImg"], img[id*="cursorImg"]').forEach((img) => {
      img.style.filter = "grayscale(1) sepia(1) saturate(4.2) hue-rotate(-10deg) brightness(0.82)";
      img.style.opacity = "0.62";
    });
  } catch (e) {
    /* ignore */
  }
}

function restyleCursors() {
  const root = document.getElementById("osmd");
  if (!root) return;
  root.querySelectorAll('img[id*="cursorImg"]').forEach((img) => {
    img.style.filter = "grayscale(1) sepia(1) saturate(4.2) hue-rotate(-10deg) brightness(0.82)";
    img.style.opacity = "0.62";
  });
}

function buildCursorSteps(osmd) {
  const cursor = osmd.cursor;
  if (!cursor || !cursor.iterator) return [];
  const steps = [];
  try {
    cursor.reset();
    cursor.hide();
    let guard = 0;
    while (guard++ < 12000) {
      const iter = cursor.iterator;
      const ts = iter?.currentTimeStamp;
      const q = ts && typeof ts.RealValue === "number" ? ts.RealValue * 4 : null;
      if (q != null) steps.push({ q });
      if (iter?.EndReached) break;
      cursor.next();
      if (cursor.iterator?.EndReached) {
        const ts2 = cursor.iterator?.currentTimeStamp;
        if (ts2 && typeof ts2.RealValue === "number") steps.push({ q: ts2.RealValue * 4 });
        break;
      }
    }
    cursor.reset();
    cursor.show();
  } catch (e) {
    console.warn("cursor scan failed", e);
    return [];
  }
  return steps;
}

/* ---------- playback ---------- */

function ensureAudio() {
  audio.ensure();
  return audio.ctx;
}

function currentSec() {
  if (!state.playing) return state.playhead;
  const ctx = audio.ctx;
  if (!ctx) return state.playhead;
  return state.anchorSec + (ctx.currentTime - state.anchorCtx) * state.rate;
}

function updatePlayButton() {
  const btn = $("btnPlay");
  btn.classList.toggle("is-playing", state.playing);
  btn.setAttribute("aria-label", state.playing ? "Pause" : "Play");
  btn.disabled = !state.hasScore;
}

async function play() {
  if (!state.hasScore || state.playing) return;
  const ctx = ensureAudio();
  await audio.resume();
  if (!ctx) {
    toast("This browser cannot play audio.");
    return;
  }
  if (state.playhead >= state.duration - 0.02) state.playhead = 0;

  audio.setActive(true);
  state.anchorCtx = ctx.currentTime;
  state.anchorSec = state.playhead;
  state.schedIndex = lowerBound(state.notes, state.playhead);
  state.playing = true;
  updatePlayButton();
}

function pause() {
  if (!state.playing) return;
  state.playhead = Math.min(state.duration, currentSec());
  state.playing = false;
  audio.setActive(false);
  updatePlayButton();
}

function togglePlay() {
  if (state.playing) pause();
  else play();
}

function seek(sec) {
  const clamped = Math.max(0, Math.min(state.duration, sec));
  state.playhead = clamped;
  if (state.playing) {
    const ctx = audio.ctx;
    state.anchorCtx = ctx ? ctx.currentTime : 0;
    state.anchorSec = clamped;
    state.schedIndex = lowerBound(state.notes, clamped);
  }
  state.cursorIndex = -1; /* force a cursor refresh */
  state.lastUiBucket = -1;
  if (!state.playing) renderFrame(0.016);
}

function setRate(next) {
  const clamped = Math.max(0.4, Math.min(1.6, Math.round(next * 100) / 100));
  if (Math.abs(clamped - state.rate) < 1e-6) return;
  if (state.playing) {
    const sec = currentSec();
    state.playhead = sec;
    state.anchorSec = sec;
    state.anchorCtx = audio.ctx ? audio.ctx.currentTime : 0;
    state.schedIndex = lowerBound(state.notes, sec);
  }
  state.rate = clamped;
  $("tempoValue").textContent = `${Math.round(clamped * 100)}%`;
}

function scheduleAudio(t) {
  const ctx = audio.ctx;
  if (!ctx) return;
  const horizon = t + 0.28 * state.rate;
  while (
    state.schedIndex < state.notes.length &&
    state.notes[state.schedIndex].startSec <= horizon
  ) {
    const n = state.notes[state.schedIndex++];
    if (!state.hands[n.hand]) continue;
    const delay = (n.startSec - t) / state.rate;
    if (delay < -0.2) continue;
    audio.note(n.midi, ctx.currentTime + Math.max(0, delay), n.durSec / state.rate, n.vel);
  }
}

/* ---------- frame loop ---------- */

function activeNotesAt(t) {
  const notes = state.notes;
  const out = [];
  let idx = lowerBound(notes, t + 0.001);
  /* walk back over anything still sounding */
  let i = idx - 1;
  let guard = 0;
  while (i >= 0 && guard++ < 2000) {
    const n = notes[i];
    if (t - n.startSec > state.maxDur + 0.5) break;
    if (n.startSec <= t && n.startSec + n.durSec > t) out.push(n);
    i--;
  }
  while (idx < notes.length && notes[idx].startSec <= t) {
    const n = notes[idx];
    if (n.startSec + n.durSec > t) out.push(n);
    idx++;
  }
  return out;
}

function renderFrame(dt) {
  let t = currentSec();
  if (state.playing) {
    if (t >= state.duration) {
      t = state.duration;
      state.playhead = state.duration;
      state.playing = false;
      audio.setActive(false);
      updatePlayButton();
    } else {
      scheduleAudio(t);
    }
  }
  t = Math.max(0, Math.min(state.duration || 0, t));

  const active = activeNotesAt(t);
  const shown = active.filter((n) => state.hands[n.hand]);
  stage.update({ notes: shown, time: performance.now() / 1000, dt });

  /* transport */
  const bucket = Math.floor(t * 10);
  if (bucket !== state.lastUiBucket) {
    state.lastUiBucket = bucket;
    const pct = state.duration ? Math.min(100, (t / state.duration) * 100) : 0;
    $("scrubFill").style.width = `${pct}%`;
    $("scrubHead").style.left = `${pct}%`;
    $("timeNow").textContent = fmtTime(t);
    $("scrub").setAttribute("aria-valuenow", String(Math.round(pct)));
  }

  updateCursor(t);
  restyleCursors();
}

function updateCursor(t) {
  if (!state.cursorSteps.length || !state.osmd || !state.osmd.cursor) return;
  const now = performance.now();
  if (now - state.lastCursorCheck < 90) return;
  state.lastCursorCheck = now;

  const q = state.timeMap ? state.timeMap.secToQ(t) : 0;
  let lo = 0;
  let hi = state.cursorSteps.length - 1;
  let target = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (state.cursorSteps[mid].q <= q + 1e-5) {
      target = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }

  const cursor = state.osmd.cursor;
  try {
    if (state.cursorIndex < 0 || target < state.cursorIndex) {
      cursor.reset();
      state.cursorIndex = 0;
    }
    let steps = target - state.cursorIndex;
    if (steps > 600) {
      cursor.reset();
      state.cursorIndex = 0;
      steps = target;
    }
    let guard = 0;
    while (state.cursorIndex < target && guard++ < 900) {
      cursor.next();
      state.cursorIndex++;
    }
    scrollToCursor();
  } catch (e) {
    /* cursor drift is not fatal */
  }
}

function scrollToCursor() {
  const el = state.osmd?.cursor?.cursorElement;
  if (!el) return;
  const scroller = $("paperScroll");
  const r = el.getBoundingClientRect();
  const c = scroller.getBoundingClientRect();
  if (!r.height) return;
  if (r.top < c.top + 24 || r.bottom > c.bottom - 40) {
    scroller.scrollTop += r.top - c.top - 70;
  }
}

function loop(prev) {
  const now = performance.now();
  const dt = Math.min(0.05, (now - prev) / 1000 || 0.016);
  renderFrame(dt);
  requestAnimationFrame(() => loop(now));
}

/* ---------- transport UI ---------- */

function resetTransportUi() {
  $("scrubFill").style.width = "0%";
  $("scrubHead").style.left = "0%";
  $("timeNow").textContent = "0:00";
  $("timeTotal").textContent = fmtTime(state.duration);
  if (state.osmd?.cursor) {
    try {
      state.osmd.cursor.reset();
      state.cursorIndex = 0;
    } catch (e) {}
  }
  $("paperScroll").scrollTop = 0;
}

function bindScrub() {
  const scrub = $("scrub");
  let dragging = false;

  const seekFromEvent = (e) => {
    const rect = scrub.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seek(x * state.duration);
  };

  scrub.addEventListener("pointerdown", (e) => {
    if (!state.hasScore) return;
    dragging = true;
    scrub.setPointerCapture(e.pointerId);
    seekFromEvent(e);
  });
  scrub.addEventListener("pointermove", (e) => {
    if (dragging) seekFromEvent(e);
  });
  scrub.addEventListener("pointerup", (e) => {
    dragging = false;
    try {
      scrub.releasePointerCapture(e.pointerId);
    } catch (err) {}
  });
  scrub.addEventListener("pointercancel", () => (dragging = false));
  scrub.addEventListener("keydown", (e) => {
    if (!state.hasScore) return;
    if (e.key === "ArrowRight") {
      seek(currentSec() + 2);
      e.preventDefault();
    } else if (e.key === "ArrowLeft") {
      seek(currentSec() - 2);
      e.preventDefault();
    }
  });
}

/* ---------- import UI ---------- */

function bindImport() {
  const input = $("fileInput");
  const open = () => input.click();
  $("btnOpen").addEventListener("click", open);
  $("btnEmptyOpen").addEventListener("click", open);

  input.addEventListener("change", () => {
    const files = Array.from(input.files || []);
    if (files.length) {
      loadFile(files[0]);
      if (files.length > 1) toast("One score at a time for now — opening the first.");
    }
    input.value = "";
  });

  let dragDepth = 0;
  const overlay = $("dropOverlay");
  window.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
    dragDepth++;
    overlay.classList.add("is-active");
  });
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    e.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) overlay.classList.remove("is-active");
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove("is-active");
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length) loadFile(files[0]);
  });

  $("btnDemo").addEventListener("click", () => {
    const xml = buildMusicXml(demoScore());
    installScore(xml, { name: "ode-to-joy", label: "Demo score" });
  });
}

/* ---------- controls ---------- */

function bindControls() {
  $("btnPlay").addEventListener("click", togglePlay);

  $("tempoDown").addEventListener("click", () => setRate(state.rate - 0.05));
  $("tempoUp").addEventListener("click", () => setRate(state.rate + 0.05));

  document.querySelectorAll(".hand-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hand = btn.dataset.hand;
      state.hands[hand] = !state.hands[hand];
      btn.classList.toggle("is-on", state.hands[hand]);
      stage.setHandEnabled(hand, state.hands[hand]);
      const both = state.hands.L && state.hands.R;
      $("stageBadge").textContent = both
        ? "Both hands"
        : state.hands.L
        ? "Left hand"
        : state.hands.R
        ? "Right hand"
        : "Silent";
      $("stageBadge").style.opacity = both ? "" : "1";
    });
  });

  $("volume").addEventListener("input", (e) => {
    audio.setVolume(Number(e.target.value) / 100);
  });

  window.addEventListener("keydown", (e) => {
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || e.metaKey || e.ctrlKey) return;
    if (e.code === "Space") {
      e.preventDefault();
      togglePlay();
    } else if (e.key === "ArrowRight") {
      seek(currentSec() + 5);
      e.preventDefault();
    } else if (e.key === "ArrowLeft") {
      seek(currentSec() - 5);
      e.preventDefault();
    } else if (e.key === "Home") {
      seek(0);
      e.preventDefault();
    }
  });

  /* first gesture unlocks audio on iOS */
  const unlock = () => {
    audio.resume().catch(() => {});
  };
  window.addEventListener("pointerdown", unlock, { once: true });
}

/* ---------- boot ---------- */

function boot() {
  bindImport();
  bindControls();
  bindScrub();
  audio.setVolume(Number($("volume").value) / 100);
  requestAnimationFrame((t) => loop(t));
  installScore(buildMusicXml(demoScore()), { name: "ode-to-joy", label: "Demo score" });
}

boot();
