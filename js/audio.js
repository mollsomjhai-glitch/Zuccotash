/*
 * audio.js — a small additive piano voice built on the Web Audio API.
 * No samples, no libraries: one periodic wave, a filter that opens with
 * velocity, and a decay shaped like a struck string.
 */

export class PianoAudio {
  constructor() {
    this.ctx = null;
    this.volume = 0.72;
    this.ready = false;
  }

  ensure() {
    if (this.ctx) return this.ctx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    const ctx = new Ctx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.volumeToGain(this.volume);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 22;
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.3;

    master.connect(comp);
    comp.connect(ctx.destination);

    const session = ctx.createGain();
    session.gain.value = 1;
    session.connect(master);

    /* a short, warm room */
    const convolver = ctx.createConvolver();
    convolver.buffer = this.makeImpulse(ctx, 1.9, 2.6);
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    const send = ctx.createGain();
    send.gain.value = 1;
    session.connect(convolver);
    convolver.connect(wet);
    wet.connect(master);

    this.master = master;
    this.session = session;
    this.wave = this.makeWave(ctx);
    this.ready = true;
    return ctx;
  }

  volumeToGain(v) {
    return Math.pow(Math.max(0, Math.min(1, v)), 1.6) * 0.95;
  }

  makeWave(ctx) {
    const harmonics = [0, 1, 0.42, 0.26, 0.14, 0.09, 0.055, 0.035, 0.022, 0.014, 0.009, 0.006];
    const real = new Float32Array(harmonics.length);
    const imag = new Float32Array(harmonics);
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  makeImpulse(ctx, seconds, decay) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buffer = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (i < rate * 0.01 ? 0.2 : 1);
      }
    }
    return buffer;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volumeToGain(v), this.ctx.currentTime, 0.05);
    }
  }

  resume() {
    const ctx = this.ensure();
    if (!ctx) return Promise.resolve();
    if (ctx.state === "suspended") return ctx.resume();
    return Promise.resolve();
  }

  setActive(on) {
    if (!this.session || !this.ctx) return;
    const g = this.session.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    if (on) {
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(1, now + 0.02);
    } else {
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0.0001, now + 0.08);
    }
  }

  /**
   * Schedule one piano note.
   * @param midi pitch
   * @param when AudioContext time
   * @param dur seconds the key is held
   * @param vel 0..1
   */
  note(midi, when, dur, vel = 0.8) {
    const ctx = this.ctx;
    if (!ctx || !this.ready) return;
    const t0 = Math.max(when, ctx.currentTime + 0.005);
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const peak = Math.min(0.19, 0.115 * vel * (1 - Math.max(0, midi - 64) * 0.0022));
    const hold = Math.max(0.18, Math.min(dur, 2.6));

    const osc = ctx.createOscillator();
    osc.setPeriodicWave(this.wave);
    osc.frequency.value = freq;
    osc.detune.value = (Math.random() - 0.5) * 4;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    const cut = Math.min(9000, 1100 + Math.pow(freq, 0.85) * 5 + vel * 1400);
    filter.frequency.setValueAtTime(cut, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, cut * 0.28), t0 + hold * 0.8);
    filter.Q.value = 0.4;

    const gain = ctx.createGain();
    const tSustain = t0 + hold;
    const tEnd = Math.max(tSustain + 0.08, t0 + dur + 0.26);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.007);
    gain.gain.exponentialRampToValueAtTime(peak * 0.42, t0 + 0.085);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * 0.085), tSustain);
    gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.session);

    osc.start(t0);
    osc.stop(tEnd + 0.03);
  }
}
