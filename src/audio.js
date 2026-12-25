// All sound is synthesised: diesel engine, turbo, wind, gravel, horn, thuds and a giant's groan.
import { clamp, damp } from './noise.js';

export class Sound {
  constructor() { this.muted = false; this.rpm = 0.2; this.gear = 1; }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC(); this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.55;
    const comp = c.createDynamicsCompressor(); this.out.connect(comp).connect(c.destination);
    const len = c.sampleRate * 2, buf = this.noise = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const loop = (type, f, q) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(this.out); s.start(); return { fl, g }; };
    this.wind = loop('bandpass', 500, 0.5); this.gravel = loop('lowpass', 300, 0.4); this.turbo = loop('bandpass', 3200, 9);
    const eg = this.eng = c.createGain(); eg.gain.value = 0; const lp = this.engLP = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 1.2;
    const sh = c.createWaveShaper(), cv = new Float32Array(257); for (let i = 0; i < 257; i++) cv[i] = Math.tanh((i / 128 - 1) * 2.6); sh.curve = cv;
    this.osc = [[1, 'sawtooth', 0.4], [0.5, 'square', 0.35], [2.01, 'sawtooth', 0.14], [0.252, 'sine', 0.6]].map(([m, t, g]) => { const o = c.createOscillator(); o.type = t; const a = c.createGain(); a.gain.value = g; o.connect(a).connect(sh); o.start(); return { o, m }; });
    sh.connect(lp).connect(eg).connect(this.out);
  }
  hold(on) { if (this.ctx) on ? this.ctx.suspend() : this.ctx.resume(); }              // silence everything while paused
  toggle() { this.muted = !this.muted; if (this.ctx) this.out.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime, 0.05); return this.muted; }
  update(dt, b, on) {
    if (!this.ctx) return;
    const v = b.speed, t = this.ctx.currentTime, tops = [6, 11, 17, 24, 32, 46];
    if (this.gear < 5 && v > tops[this.gear]) { this.gear++; this.hiss(0.05); } else if (this.gear > 0 && v < tops[this.gear - 1] * 0.82) this.gear--;
    const lo = this.gear ? tops[this.gear - 1] * 0.7 : 0, want = b.contacts ? clamp((v - lo) / (tops[this.gear] - lo), 0.12, 1) : clamp(this.rpm + b.throttle * 0.5, 0.2, 1.1);
    this.rpm = damp(this.rpm, want, 5, dt); const f = 34 + this.rpm * 62, set = (p, x) => p.setTargetAtTime(x, t, 0.04);
    for (const o of this.osc) set(o.o.frequency, f * o.m); set(this.engLP.frequency, 170 + this.rpm * 420 + b.throttle * 560 + (b.boosting ? 500 : 0)); set(this.eng.gain, on ? 0.16 + b.throttle * 0.17 : 0);
    set(this.wind.g.gain, on ? clamp(v / 45) ** 2 * (b.grounded ? 0.16 : 0.42) : 0); set(this.wind.fl.frequency, 280 + v * 16);
    set(this.gravel.g.gain, on ? (b.contacts / 6) * clamp(v / 32) * 0.55 : 0); set(this.gravel.fl.frequency, 160 + v * 13);
    set(this.turbo.g.gain, on && b.boosting ? 0.3 : 0); set(this.turbo.fl.frequency, 2300 + this.rpm * 1800);
  }
  burst(type, f0, f1, dur, vol, q = 0.7) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + dur);
  }
  tone(type, f0, f1, dur, vol, attack = 0.005) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(this.out); o.start(t); o.stop(t + dur);
  }
  hiss(v = 0.16) { this.burst('highpass', 3500, 6000, 0.32, v); }
  thud(k) { this.tone('sine', 95, 32, 0.45, 0.9 * k); this.burst('lowpass', 900, 120, 0.5, 0.9 * k); this.burst('bandpass', 2600, 1400, 0.16, 0.25 * k, 3); }
  crunch() { this.burst('bandpass', 1500, 400, 0.3, 0.8, 1.2); this.tone('square', 150, 60, 0.12, 0.25); }
  rumble() { this.burst('lowpass', 420, 60, 1.5, 0.9); this.tone('sine', 52, 26, 1.2, 0.7, 0.05); }
  groan() { this.tone('sawtooth', 58, 31, 3.4, 0.2, 0.7); this.tone('sine', 41, 27, 3.8, 0.8, 0.8); this.tone('triangle', 87, 45, 3, 0.3, 0.9); this.burst('lowpass', 260, 90, 3.2, 0.5); }
  horn() { for (const f of [233, 294, 349]) this.tone('sawtooth', f, f * 0.985, 0.85, 0.12, 0.03); }
  coin() { this.tone('triangle', 660, 662, 0.12, 0.25); setTimeout(() => this.tone('triangle', 990, 992, 0.22, 0.25), 80); }
}
