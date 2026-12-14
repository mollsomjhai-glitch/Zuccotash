/*
 * stage.js — an SVG piano keyboard seen from above, with two procedural hands
 * that reach for the keys that are sounding right now.
 *
 * World units: one white key is 100 wide; the keyboard is 52 white keys across
 * (A0..C8). The camera pans horizontally and keeps the hands in view.
 */

const WK_W = 100;
const WK_LEN = 340;
const BK_W = 60;
const BK_LEN = 204;
const WORLD_H = 620;
const FIRST_MIDI = 21;
const LAST_MIDI = 108;
const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_PCS = [1, 3, 6, 8, 10];

const isWhite = (m) => WHITE_PCS.includes(((m % 12) + 12) % 12);
const isBlack = (m) => BLACK_PCS.includes(((m % 12) + 12) % 12);

const NOTE_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

let uid = 0;
const nextId = (p) => `${p}${++uid}`;

/* ---------- small geometry helpers ---------- */

function catmullRomPath(points, closed = true) {
  if (points.length < 2) return "";
  const p = closed ? [points[points.length - 1], ...points, points[0], points[1]] : [points[0], ...points, points[points.length - 1]];
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 1; i < p.length - 2; i++) {
    const p0 = p[i - 1], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  if (closed) d += " Z";
  return d;
}

function cubicPoint(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  return {
    x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
    y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
  };
}

/** A rounded, tapered ribbon along a spine — used for fingers and thumbs. */
function ribbonPath(spine, w0, w1) {
  const n = spine.length;
  if (n < 2) return "";
  const widthAt = (i) => w0 + (w1 - w0) * (i / (n - 1));
  const left = [];
  const right = [];
  for (let i = 0; i < n; i++) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(n - 1, i + 1)];
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const nx = -dy;
    const ny = dx;
    const w = widthAt(i) / 2;
    left.push({ x: spine[i].x + nx * w, y: spine[i].y + ny * w });
    right.push({ x: spine[i].x - nx * w, y: spine[i].y - ny * w });
  }

  const tip = spine[n - 1];
  const prev = spine[n - 2];
  let tx = tip.x - prev.x;
  let ty = tip.y - prev.y;
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl;
  ty /= tl;
  const nx = -ty;
  const ny = tx;
  const r = widthAt(n - 1) / 2;

  const cap = [];
  for (let a = 74; a >= -74; a -= 14.8) {
    const phi = (a * Math.PI) / 180;
    cap.push({
      x: tip.x + (tx * Math.cos(phi) + nx * Math.sin(phi)) * r,
      y: tip.y + (ty * Math.cos(phi) + ny * Math.sin(phi)) * r,
    });
  }

  let d = `M ${left[0].x.toFixed(2)} ${left[0].y.toFixed(2)}`;
  for (let i = 1; i < n; i++) d += ` L ${left[i].x.toFixed(2)} ${left[i].y.toFixed(2)}`;
  for (const c of cap) d += ` L ${c.x.toFixed(2)} ${c.y.toFixed(2)}`;
  for (let i = n - 1; i >= 0; i--) d += ` L ${right[i].x.toFixed(2)} ${right[i].y.toFixed(2)}`;
  d += " Z";
  return d;
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ---------- the view ---------- */

export class StageView {
  constructor(svg) {
    this.svg = svg;
    this.keys = new Map();
    this.pressed = new Set();
    this.camX = null;
    this.camW = 2000;
    this.lastTime = 0;
    this.hasRendered = false;
    this.hands = {
      L: { tips: null, center: null, knuckleY: 430, alpha: 1, targetAlpha: 1 },
      R: { tips: null, center: null, knuckleY: 430, alpha: 1, targetAlpha: 1 },
    };
    this.handEnabled = { L: true, R: true };
    this.build();
  }

  /* ----- static structure ----- */

  build() {
    const svg = this.svg;
    const NS = "http://www.w3.org/2000/svg";
    svg.innerHTML = "";

    const defs = document.createElementNS(NS, "defs");
    defs.innerHTML = `
      <linearGradient id="whiteKey" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fdfaf2"/>
        <stop offset="0.55" stop-color="#f3ecdc"/>
        <stop offset="1" stop-color="#e2d6bf"/>
      </linearGradient>
      <linearGradient id="whiteKeyFront" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#d8c9ae"/>
        <stop offset="1" stop-color="#b9a586"/>
      </linearGradient>
      <linearGradient id="blackKey" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#4a423a"/>
        <stop offset="0.14" stop-color="#2b2622"/>
        <stop offset="0.85" stop-color="#16130f"/>
        <stop offset="1" stop-color="#241f19"/>
      </linearGradient>
      <linearGradient id="pressWhite" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#ffd9a2" stop-opacity="0.0"/>
        <stop offset="0.45" stop-color="#ffc176" stop-opacity="0.55"/>
        <stop offset="1" stop-color="#f0a24f" stop-opacity="0.85"/>
      </linearGradient>
      <linearGradient id="pressBlack" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#e0a25c" stop-opacity="0.85"/>
        <stop offset="1" stop-color="#a96a2c" stop-opacity="0.35"/>
      </linearGradient>
      <linearGradient id="rail" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#120d0a"/>
        <stop offset="0.35" stop-color="#1d1510"/>
        <stop offset="1" stop-color="#080605"/>
      </linearGradient>
      <linearGradient id="keyShade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#000" stop-opacity="0.30"/>
        <stop offset="0.22" stop-color="#000" stop-opacity="0"/>
        <stop offset="0.78" stop-color="#000" stop-opacity="0"/>
        <stop offset="1" stop-color="#000" stop-opacity="0.22"/>
      </linearGradient>
      <linearGradient id="skinR" x1="0.05" y1="0" x2="0.78" y2="1">
        <stop offset="0" stop-color="#f6d0b2"/>
        <stop offset="0.34" stop-color="#e3ac83"/>
        <stop offset="0.72" stop-color="#c4835a"/>
        <stop offset="1" stop-color="#95583a"/>
      </linearGradient>
      <linearGradient id="skinL" x1="0.95" y1="0" x2="0.22" y2="1">
        <stop offset="0" stop-color="#f6d0b2"/>
        <stop offset="0.34" stop-color="#e3ac83"/>
        <stop offset="0.72" stop-color="#c4835a"/>
        <stop offset="1" stop-color="#95583a"/>
      </linearGradient>
      <radialGradient id="palmR" cx="42%" cy="18%" r="86%">
        <stop offset="0" stop-color="#f9d8ba"/>
        <stop offset="0.3" stop-color="#eab894"/>
        <stop offset="0.62" stop-color="#d59a70"/>
        <stop offset="0.86" stop-color="#b87850"/>
        <stop offset="1" stop-color="#955a3b"/>
      </radialGradient>
      <radialGradient id="palmL" cx="58%" cy="18%" r="86%">
        <stop offset="0" stop-color="#f9d8ba"/>
        <stop offset="0.3" stop-color="#eab894"/>
        <stop offset="0.62" stop-color="#d59a70"/>
        <stop offset="0.86" stop-color="#b87850"/>
        <stop offset="1" stop-color="#955a3b"/>
      </radialGradient>
      <linearGradient id="nail" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0" stop-color="#ffe9d2"/>
        <stop offset="0.6" stop-color="#f0cdb0"/>
        <stop offset="1" stop-color="#d9a982"/>
      </linearGradient>
      <filter id="softShadow" x="-30%" y="-30%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="8"/>
      </filter>
      <filter id="softBlur" x="-30%" y="-30%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="16"/>
      </filter>
      <linearGradient id="armFade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#0b0806" stop-opacity="0"/>
        <stop offset="0.45" stop-color="#0d0a08" stop-opacity="0.5"/>
        <stop offset="1" stop-color="#0d0a08" stop-opacity="1"/>
      </linearGradient>
    `;
    svg.appendChild(defs);

    const camera = document.createElementNS(NS, "g");
    camera.setAttribute("id", "camera");
    svg.appendChild(camera);
    this.camera = camera;

    /* back rail above the keys */
    const backRail = document.createElementNS(NS, "rect");
    backRail.setAttribute("x", -4000);
    backRail.setAttribute("y", -900);
    backRail.setAttribute("width", 14000);
    backRail.setAttribute("height", 900);
    backRail.setAttribute("fill", "url(#rail)");
    camera.appendChild(backRail);

    const keyboard = document.createElementNS(NS, "g");
    this.keyLabels = document.createElementNS(NS, "g");
    this.keyLabels.setAttribute("pointer-events", "none");
    this.keyLabels.setAttribute("opacity", "1");
    keyboard.setAttribute("id", "keyboard");
    camera.appendChild(keyboard);
    this.keyboard = keyboard;

    /* white keys first */
    let wi = 0;
    const whiteRects = [];
    for (let m = FIRST_MIDI; m <= LAST_MIDI; m++) {
      if (!isWhite(m)) continue;
      const x = wi * WK_W;
      const g = document.createElementNS(NS, "g");
      const rect = document.createElementNS(NS, "rect");
      rect.setAttribute("x", x + 0.7);
      rect.setAttribute("y", 0);
      rect.setAttribute("width", WK_W - 1.4);
      rect.setAttribute("height", WK_LEN);
      rect.setAttribute("rx", 2.5);
      rect.setAttribute("fill", "url(#whiteKey)");
      rect.setAttribute("stroke", "#c9b795");
      rect.setAttribute("stroke-width", "1");
      g.appendChild(rect);

      const hl = document.createElementNS(NS, "rect");
      hl.setAttribute("x", x + 0.7);
      hl.setAttribute("y", 0);
      hl.setAttribute("width", WK_W - 1.4);
      hl.setAttribute("height", WK_LEN);
      hl.setAttribute("rx", 2.5);
      hl.setAttribute("fill", "url(#pressWhite)");
      hl.setAttribute("opacity", "0");
      hl.style.transition = "opacity 90ms linear";
      g.appendChild(hl);


      if (m % 12 === 0) {
        const label = document.createElementNS(NS, "text");
        label.setAttribute("x", x + WK_W / 2);
        label.setAttribute("y", WK_LEN - 26);
        label.setAttribute("text-anchor", "middle");
        label.setAttribute("font-family", "Inter, sans-serif");
        label.setAttribute("font-size", "19");
        label.setAttribute("fill", "#5c4530");
        label.setAttribute("opacity", "0.62");
        label.setAttribute("letter-spacing", "0.5");
        label.textContent = `C${m / 12 - 1}`;
        this.keyLabels.appendChild(label);
      }

      keyboard.appendChild(g);
      this.keys.set(m, { base: rect, hl, black: false, x: x + WK_W / 2 });
      whiteRects.push({ g, x, m });
      wi++;
    }

    /* front edge of the white keys */
    const front = document.createElementNS(NS, "rect");
    front.setAttribute("x", -2);
    front.setAttribute("y", WK_LEN - 7);
    front.setAttribute("width", wi * WK_W + 4);
    front.setAttribute("height", 9);
    front.setAttribute("fill", "url(#whiteKeyFront)");
    front.setAttribute("opacity", "0.85");
    keyboard.appendChild(front);

    /* black keys */
    const blackGroup = document.createElementNS(NS, "g");
    keyboard.appendChild(blackGroup);
    for (let m = FIRST_MIDI; m <= LAST_MIDI; m++) {
      if (!isBlack(m)) continue;
      const prevWhiteIndex = this.whiteIndexOf(m - 1);
      if (prevWhiteIndex == null) continue;
      const cx = (prevWhiteIndex + 1) * WK_W;
      const x = cx - BK_W / 2;

      const g = document.createElementNS(NS, "g");
      const shadow = document.createElementNS(NS, "rect");
      shadow.setAttribute("x", x - 1.5);
      shadow.setAttribute("y", 1);
      shadow.setAttribute("width", BK_W + 3);
      shadow.setAttribute("height", BK_LEN + 6);
      shadow.setAttribute("rx", 5);
      shadow.setAttribute("fill", "#000");
      shadow.setAttribute("opacity", "0.35");
      shadow.setAttribute("filter", "url(#softShadow)");
      g.appendChild(shadow);

      const rect = document.createElementNS(NS, "rect");
      rect.setAttribute("x", x);
      rect.setAttribute("y", 0);
      rect.setAttribute("width", BK_W);
      rect.setAttribute("height", BK_LEN);
      rect.setAttribute("rx", 4);
      rect.setAttribute("fill", "url(#blackKey)");
      g.appendChild(rect);

      const gloss = document.createElementNS(NS, "rect");
      gloss.setAttribute("x", x + 4);
      gloss.setAttribute("y", 3);
      gloss.setAttribute("width", BK_W - 8);
      gloss.setAttribute("height", 16);
      gloss.setAttribute("rx", 3);
      gloss.setAttribute("fill", "#ffffff");
      gloss.setAttribute("opacity", "0.07");
      g.appendChild(gloss);

      const hl = document.createElementNS(NS, "rect");
      hl.setAttribute("x", x);
      hl.setAttribute("y", 0);
      hl.setAttribute("width", BK_W);
      hl.setAttribute("height", BK_LEN);
      hl.setAttribute("rx", 4);
      hl.setAttribute("fill", "url(#pressBlack)");
      hl.setAttribute("opacity", "0");
      hl.style.transition = "opacity 90ms linear";
      g.appendChild(hl);

      blackGroup.appendChild(g);
      this.keys.set(m, { base: rect, hl, black: true, x: cx });
    }

    /* shading over the key bed */
    const shade = document.createElementNS(NS, "rect");
    shade.setAttribute("x", -2);
    shade.setAttribute("y", 0);
    shade.setAttribute("width", wi * WK_W + 4);
    shade.setAttribute("height", WK_LEN);
    shade.setAttribute("fill", "url(#keyShade)");
    shade.setAttribute("pointer-events", "none");
    keyboard.appendChild(shade);

    /* the body of the piano in front of the keys */
    const rail = document.createElementNS(NS, "rect");
    rail.setAttribute("x", -4000);
    rail.setAttribute("y", WK_LEN + 2);
    rail.setAttribute("width", 14000);
    rail.setAttribute("height", WORLD_H + 900);
    rail.setAttribute("fill", "url(#rail)");
    camera.appendChild(rail);

    const railGlow = document.createElementNS(NS, "rect");
    railGlow.setAttribute("x", -4000);
    railGlow.setAttribute("y", WK_LEN + 2);
    railGlow.setAttribute("width", 14000);
    railGlow.setAttribute("height", 34);
    railGlow.setAttribute("fill", "#ffffff");
    railGlow.setAttribute("opacity", "0.035");
    camera.appendChild(railGlow);

    /* hands */
    this.handsEl = {};
    for (const side of ["L", "R"]) {
      const g = document.createElementNS(NS, "g");
      g.setAttribute("opacity", "1");

      const shadow = document.createElementNS(NS, "path");
      shadow.setAttribute("fill", "#000");
      shadow.setAttribute("opacity", "0.2");
      shadow.setAttribute("filter", "url(#softShadow)");
      g.appendChild(shadow);

      /* soft contact shadow cast by the fingers onto the keys */
      const castGroup = document.createElementNS(NS, "g");
      castGroup.setAttribute("filter", "url(#softBlur)");
      castGroup.setAttribute("opacity", "0.3");
      const cast = [];
      for (let i = 0; i < 5; i++) {
        const s = document.createElementNS(NS, "path");
        s.setAttribute("fill", "#2a0f06");
        castGroup.appendChild(s);
        cast.push(s);
      }
      g.appendChild(castGroup);

      const fingerGroup = document.createElementNS(NS, "g");
      const fingers = [];
      for (let i = 1; i <= 4; i++) {
        const p = document.createElementNS(NS, "path");
        p.setAttribute("fill", `url(#skin${side})`);
        p.setAttribute("stroke", "rgba(112,62,36,0.46)");
        p.setAttribute("stroke-width", "1.2");
        fingerGroup.appendChild(p);
        fingers.push(p);
      }
      g.appendChild(fingerGroup);

      const thumb = document.createElementNS(NS, "path");
      thumb.setAttribute("fill", `url(#skin${side})`);
      thumb.setAttribute("stroke", "rgba(112,62,36,0.46)");
      thumb.setAttribute("stroke-width", "1.2");
      g.appendChild(thumb);

      const palm = document.createElementNS(NS, "path");
      palm.setAttribute("fill", `url(#palm${side})`);
      palm.setAttribute("stroke", "rgba(112,62,36,0.4)");
      palm.setAttribute("stroke-width", "1.2");
      g.appendChild(palm);


      const nails = [];
      for (let i = 0; i < 5; i++) {
        const n = document.createElementNS(NS, "ellipse");
        n.setAttribute("fill", "url(#nail)");
        n.setAttribute("opacity", "0.78");
        n.setAttribute("stroke", "rgba(140,88,58,0.25)");
        n.setAttribute("stroke-width", "1");
        g.appendChild(n);
        nails.push(n);
      }

      /* knuckle highlights sit on top of the palm */
      const knuckles = document.createElementNS(NS, "g");
      knuckles.setAttribute("opacity", "0.5");
      const knuckleEls = [];
      for (let i = 0; i < 5; i++) {
        const e = document.createElementNS(NS, "ellipse");
        e.setAttribute("fill", "#fff1df");
        e.setAttribute("opacity", "0.22");
        knuckles.appendChild(e);
        knuckleEls.push(e);
      }
      g.appendChild(knuckles);

      this.camera.appendChild(g);
      this.handsEl[side] = { g, shadow, cast, fingers, palm, thumb, knuckleEls, nails };
    }

    camera.appendChild(this.keyLabels);

    const fade = document.createElementNS(NS, "rect");
    fade.setAttribute("x", -4000);
    fade.setAttribute("y", WORLD_H - 170);
    fade.setAttribute("width", 14000);
    fade.setAttribute("height", 210);
    fade.setAttribute("fill", "url(#armFade)");
    fade.setAttribute("pointer-events", "none");
    this.camera.appendChild(fade);

    this.wiCount = wi;
    this.totalWidth = wi * WK_W;
  }

  whiteIndexOf(midi) {
    let idx = 0;
    for (let m = FIRST_MIDI; m <= LAST_MIDI; m++) {
      if (isWhite(m)) {
        if (m === midi) return idx;
        idx++;
      } else if (m === midi) {
        return null;
      }
    }
    return null;
  }

  keyX(midi) {
    const k = this.keys.get(midi);
    return k ? k.x : null;
  }

  /* ----- per frame ----- */

  setHandEnabled(hand, on) {
    this.handEnabled[hand] = on;
    if (this.handsEl[hand]) this.handsEl[hand].g.style.display = on ? "" : "none";
    this.refreshPressed();
  }

  setPressed(notes) {
    this.pendingPressed = notes;
  }

  refreshPressed() {
    if (!this.pendingPressed) return;
    const next = new Set();
    for (const n of this.pendingPressed) next.add(n.midi);
    for (const midi of next) if (!this.pressed.has(midi)) this.keys.get(midi)?.hl.setAttribute("opacity", "0.92");
    for (const midi of this.pressed) if (!next.has(midi)) this.keys.get(midi)?.hl.setAttribute("opacity", "0");
    this.pressed = next;
  }

  /**
   * @param {object} frame
   *  frame.notes: [{midi, hand}] currently sounding
   *  frame.time: seconds since start (for idle breathing)
   *  frame.dt: delta seconds
   */
  update(frame) {
    const { notes = [], time = 0, dt = 0.016 } = frame;
    this.pendingPressed = notes;
    this.refreshPressed();
    this.updateCamera(notes, dt);
    for (const side of ["L", "R"]) {
      this.updateHand(side, notes.filter((n) => n.hand === side), time, dt);
    }
  }

  updateCamera(notes, dt) {
    const rect = this.svg.getBoundingClientRect();
    const aspect = rect.width && rect.height ? rect.width / rect.height : 3;
    const camW = clamp(WORLD_H * aspect, 1150, 5200);
    this.camW = camW;

    let target;
    const total = this.totalWidth;
    if (notes.length) {
      const xs = notes.map((n) => this.keyX(n.midi)).filter((v) => v != null);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      target = (minX + maxX) / 2;
      if (maxX - minX > camW * 0.72) target = (minX + maxX) / 2;
    } else {
      target = this.camX != null ? this.camX + camW / 2 : this.keyX(60) || total / 2;
      if (this.camX == null) target = this.keyX(60) || total / 2;
    }

    target = clamp(target, camW / 2, total - camW / 2);
    if (this.camX == null) {
      this.camX = target - camW / 2;
    } else {
      const currentCenter = this.camX + camW / 2;
      const k = clamp(dt * 4.2, 0, 1);
      const nextCenter = lerp(currentCenter, target, k);
      this.camX = nextCenter - camW / 2;
    }
    this.camX = clamp(this.camX, 0, Math.max(0, total - camW));

    this.svg.setAttribute("viewBox", `${this.camX.toFixed(1)} 0 ${camW.toFixed(1)} ${WORLD_H}`);
  }

  /* hand rig */

  handOffsets(side) {
    /* knuckle line across the hand, thumb first, in world units */
    const base = [-206, -146, -49, 49, 146];
    const sign = side === "R" ? 1 : -1;
    return base.map((v) => v * sign);
  }

  updateHand(side, notes, time, dt) {
    const st = this.hands[side];
    const el = this.handsEl[side];
    const offsets = this.handOffsets(side);
    const knuckleDrop = [40, 0, -8, 0, 14];
    const reach = [150, 186, 196, 180, 142];
    const widthBase = [106, 100, 102, 96, 82];
    const widthTip = [70, 66, 68, 62, 50];

    const keyed = notes
      .map((n) => ({ x: this.keyX(n.midi), midi: n.midi, black: isBlack(n.midi) }))
      .filter((n) => n.x != null);

    /* right hand: thumb takes the lowest note; left hand: the highest */
    const sorted = [...keyed].sort((a, b) => (side === "R" ? a.x - b.x : b.x - a.x));
    const assigned = sorted.slice(0, 5);

    const blackRatio = assigned.length
      ? assigned.filter((a) => a.black).length / assigned.length
      : 0;
    const knuckleTargetY = 446 - 44 * blackRatio;

    let center;
    let spread = 1;
    if (assigned.length >= 2) {
      const first = assigned[0];
      const last = assigned[assigned.length - 1];
      const baseDelta = offsets[assigned.length - 1] - offsets[0];
      if (Math.abs(baseDelta) > 10) {
        spread = clamp((last.x - first.x) / baseDelta, 0.8, 1.18);
      }
      let sum = 0;
      assigned.forEach((note, i) => {
        sum += note.x - offsets[i] * spread;
      });
      center = sum / assigned.length;
    } else if (assigned.length === 1) {
      center = assigned[0].x - offsets[0] * 1;
    } else {
      const restX = side === "R" ? this.keyX(64) : this.keyX(52);
      const idle = Math.sin(time * 0.6 + (side === "R" ? 0 : 1.9)) * 5;
      center = (restX || 2400) + idle;
    }

    if (st.center == null) st.center = center;
    else st.center = lerp(st.center, center, clamp(dt * 8, 0, 1));
    st.knuckleY = st.knuckleY == null
      ? knuckleTargetY
      : lerp(st.knuckleY, knuckleTargetY, clamp(dt * 8, 0, 1));

    const c = st.center;
    const ky = st.knuckleY;

    /* fingertip targets */
    const targets = [];
    for (let f = 0; f < 5; f++) {
      const knuckleX = c + offsets[f] * spread;
      const note = assigned[f];
      let tx;
      let ty;
      if (note) {
        tx = note.x;
        ty = (note.black ? 192 : 274) + (f - 2) * 3;
      } else {
        tx = knuckleX + (f - 2) * (side === "R" ? -3 : 3);
        ty = ky + knuckleDrop[f] - reach[f] * 0.8;
      }
      targets.push({ x: tx, y: ty });
    }

    if (!st.tips) st.tips = targets.map((t) => ({ x: t.x, y: t.y }));
    else {
      const k = clamp(dt * 13, 0, 1);
      st.tips = targets.map((t, i) => ({
        x: lerp(st.tips[i].x, t.x, k),
        y: lerp(st.tips[i].y, t.y, k),
      }));
    }

    const fingerPath = (f) => {
      const base = { x: c + offsets[f] * spread, y: ky + knuckleDrop[f] };
      const tip = st.tips[f];
      const dx = tip.x - base.x;
      const dy = tip.y - base.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const bow = f === 0 ? 2 : 3 + f * 0.6;
      const c1 = { x: base.x + dx * 0.28 + nx * bow, y: base.y + dy * 0.28 + ny * bow };
      const c2 = { x: base.x + dx * 0.7 + nx * bow * 0.65, y: base.y + dy * 0.7 + ny * bow * 0.65 };
      const spine = [];
      for (let i = 0; i <= 10; i++) spine.push(cubicPoint(base, c1, c2, tip, i / 10));
      return spine;
    };

    for (let f = 1; f <= 4; f++) {
      const d = ribbonPath(fingerPath(f), widthBase[f], widthTip[f]);
      el.fingers[f - 1].setAttribute("d", d);
      el.cast[f - 1].setAttribute("d", d);
      el.cast[f - 1].setAttribute("transform", "translate(9 16)");
    }

    /* palm and forearm: knuckles on top, wrist running off the stage edge */
    const thumbX = c + offsets[0] * spread;
    const pinkyX = c + offsets[4] * spread;
    const xL = Math.min(thumbX, pinkyX) - 34;
    const xR = Math.max(thumbX, pinkyX) + 32;

    const wristR = c + (xR - c) * 0.56;
    const wristL = c + (xL - c) * 0.56;
    const palmPts = [
      { x: xL - 6, y: ky + 96 },
      { x: xL - 2, y: ky + 34 },
      { x: xL + (xR - xL) * 0.12, y: ky + 2 },
      { x: xL + (xR - xL) * 0.34, y: ky - 6 },
      { x: xL + (xR - xL) * 0.58, y: ky - 4 },
      { x: xR - (xR - xL) * 0.14, y: ky + 4 },
    ];
    palmPts.push(
      { x: xR + 2, y: ky + 36 },
      { x: xR + 4, y: ky + 96 },
      { x: c + (xR - c) * 0.74, y: ky + 210 },
      { x: wristR, y: ky + 330 },
      { x: wristR + 4, y: ky + 560 },
      { x: wristL - 4, y: ky + 560 },
      { x: wristL, y: ky + 330 },
      { x: c + (xL - c) * 0.74, y: ky + 210 },
      { x: xL - 4, y: ky + 96 }
    );

    const palmD = catmullRomPath(palmPts, true);
    el.palm.setAttribute("d", palmD);

    el.shadow.setAttribute("d", palmD);
    el.shadow.setAttribute(
      "transform",
      `translate(${side === "R" ? 7 : -7} 13)`
    );

    /* thumb reaches out from the heel of the palm */
    /* the thumb sits on the outside edge of the palm, never across the fingers */
    const thumbBase = {
      x: c + offsets[0] * spread + (side === "R" ? 34 : -34),
      y: ky + 148,
    };
    const ttip = st.tips[0];
    const tdx = ttip.x - thumbBase.x;
    const tdy = ttip.y - thumbBase.y;
    const tlen = Math.hypot(tdx, tdy) || 1;
    const tnx = -tdy / tlen;
    const tny = tdx / tlen;
    const tc1 = { x: thumbBase.x + tdx * 0.26 + tnx * 16, y: thumbBase.y + tdy * 0.26 + tny * 16 };
    const tc2 = { x: thumbBase.x + tdx * 0.7 + tnx * 9, y: thumbBase.y + tdy * 0.7 + tny * 9 };
    const tSpine = [];
    for (let i = 0; i <= 9; i++) tSpine.push(cubicPoint(thumbBase, tc1, tc2, ttip, i / 9));
    const thumbD = ribbonPath(tSpine, 76, 52);
    el.thumb.setAttribute("d", thumbD);
    el.cast[4].setAttribute("d", thumbD);
    el.cast[4].setAttribute("transform", "translate(9 16)");

    /* knuckle highlights */
    for (let f = 0; f < 5; f++) {
      const kx = c + offsets[f] * spread;
      const e = el.knuckleEls[f];
      e.setAttribute("cx", kx);
      e.setAttribute("cy", ky + knuckleDrop[f] - 26);
      e.setAttribute("rx", Math.min(30, widthBase[f] * 0.38));
      e.setAttribute("ry", 13);
    }

    /* nails */
    for (let f = 0; f < 5; f++) {
      const tip = st.tips[f];
      const base = { x: c + offsets[f] * spread, y: ky + knuckleDrop[f] };
      let dx = tip.x - base.x;
      let dy = tip.y - base.y;
      const dl = Math.hypot(dx, dy) || 1;
      dx /= dl;
      dy /= dl;
      const nx = tip.x - dx * 13;
      const ny = tip.y - dy * 13;
      const n = el.nails[f];
      n.setAttribute("cx", nx.toFixed(2));
      n.setAttribute("cy", ny.toFixed(2));
      n.setAttribute("rx", (widthTip[f] * 0.36).toFixed(2));
      n.setAttribute("ry", (widthTip[f] * 0.25).toFixed(2));
      n.setAttribute("transform", `rotate(${((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1)} ${nx.toFixed(2)} ${ny.toFixed(2)})`);
    }

    /* fade a hand that drifts out of view */
    const halfW = this.camW / 2;
    const camCenter = this.camX + halfW;
    const dist = Math.abs(c - camCenter);
    const fade = clamp((halfW + 90 - dist) / 230, 0, 1);
    el.g.setAttribute("opacity", (0.42 + 0.58 * fade).toFixed(3));
  }
}
