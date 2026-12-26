import { gain, biquad, ping, sweep, SILENT, Smoothed } from './nodes.js';
import { clamp01 } from '../core/math.js';

/**
 * The score. An original eight-bar tune over a baião groove, in D mixolydian,
 * played by five synthesised instruments: zabumba, triangle, bass, plucked
 * viola and a reed-like flute. Nothing is sampled.
 *
 * It is one arrangement with a fader on every part. `intensity` (0..1) says how
 * much of the band is playing: groove and bass alone when the river is calm,
 * then the viola, then the flute, then the snare. A boss or a storm changes the
 * harmony and the tune as well, at the next bar line, so the change lands as
 * music and not as a cut.
 *
 * Notes are written a fraction of a second ahead on the audio clock; the frame
 * loop only has to call `schedule` often enough, and a dropped frame is not
 * heard.
 */
const STEPS = 16; // sixteenths in a bar
const LOOKAHEAD = 0.18;
const BPM_CALM = 112;
const BPM_HOT = 126;

const midi = (n) => 440 * 2 ** ((n - 69) / 12);

// Chords as [bass, then three tones for the viola], one per bar.
const CALM = [
  [38, 62, 66, 69], [36, 60, 64, 67], [43, 59, 62, 67], [38, 62, 66, 69],
  [35, 59, 62, 66], [36, 60, 64, 67], [43, 59, 62, 67], [45, 61, 64, 69],
];
const DANGER = [
  [35, 59, 62, 66], [35, 59, 62, 66], [43, 59, 62, 67], [45, 60, 64, 69],
  [35, 59, 62, 66], [38, 62, 66, 69], [40, 59, 64, 67], [42, 58, 61, 66],
];
// [step, note, length in steps]
const TUNE = [
  [[0, 81, 3], [3, 79, 3], [6, 78, 2], [8, 81, 4], [14, 83, 2]],
  [[0, 84, 6], [6, 83, 2], [8, 79, 6]],
  [[0, 79, 3], [3, 76, 3], [6, 74, 2], [8, 71, 4], [12, 74, 2], [14, 79, 2]],
  [[0, 78, 6], [8, 76, 2], [10, 78, 2], [12, 74, 4]],
  [[0, 78, 3], [3, 83, 3], [6, 86, 2], [8, 83, 3], [11, 81, 4]],
  [[0, 79, 3], [3, 84, 3], [6, 83, 2], [8, 79, 3], [11, 76, 5]],
  [[0, 83, 2], [2, 81, 2], [4, 79, 2], [6, 83, 2], [8, 86, 6], [14, 83, 2]],
  [[0, 81, 8], [10, 76, 2], [12, 79, 2], [14, 81, 2]],
];
const ALARM = [
  [[0, 71, 2], [3, 71, 2], [6, 74, 2], [8, 73, 4]], [[0, 71, 2], [3, 71, 2], [6, 78, 2], [8, 76, 4]],
  [[0, 79, 3], [3, 78, 3], [6, 74, 6]], [[0, 76, 3], [3, 72, 3], [6, 69, 6]],
  [[0, 71, 2], [3, 71, 2], [6, 74, 2], [8, 78, 4]], [[0, 81, 3], [3, 78, 3], [6, 74, 6]],
  [[0, 79, 2], [3, 79, 2], [6, 76, 2], [8, 71, 6]], [[0, 73, 4], [4, 78, 4], [8, 82, 8]],
];
const KICK = [1, 0, 0, 0.75, 0, 0, 0, 0, 0.9, 0, 0, 0.75, 0, 0, 0, 0];
const SLAP = [0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0, 0.7, 0];
const TRI = [0.5, 0.25, 1, 0.3, 0.5, 0.25, 1, 0.3, 0.5, 0.25, 1, 0.3, 0.5, 0.25, 1, 0.3];
const BASS = [[0, 0, 3], [3, 0, 3], [6, 7, 2], [8, 0, 3], [11, 7, 3], [14, 10, 2]];
const PLUCK = [1, 3, 2, 3, 1, 3, 2, 1, 3, 2, 3, 1, 3, 2, 3, 2];
// Each place on the river sits in a slightly different key.
const PLACE_KEY = [0, -2, -5, 2, -3];

export class Music {
  constructor(ctx, dest, send, noise) {
    this.ctx = ctx;
    this.noise = noise;
    this.out = gain(ctx, 0);
    this.tone = biquad(ctx, 'lowpass', 16000, 0.5);
    this.tone.connect(this.out);
    this.out.connect(dest);
    this.wet = gain(ctx, 0.16);
    this.out.connect(this.wet);
    this.wet.connect(send);

    this.pOut = new Smoothed(this.out.gain, 0.35, 0.002);
    this.pTone = new Smoothed(this.tone.frequency, 0.4, 20);
    this.enabled = true;
    this.intensity = 0;
    this.danger = false;
    this.key = 0;
    this.step = 0;
    this.bar = 0;
    this.next = 0;
    this.playing = false;
  }

  start(t) {
    this.playing = true;
    this.next = t;
  }

  /** @param s { intensity, danger, place, low, alive } */
  update(now, s) {
    this.intensity = clamp01(s.intensity);
    this.want = s;
    // Low fuel pulls the band back and dulls it, so the heartbeat is in front.
    this.pOut.set(this.enabled ? (s.alive ? 0.5 : 0.2) * (1 - 0.55 * s.low) : 0, now);
    this.pTone.set(s.alive ? 16000 - 13500 * s.low : 900, now);
    this.schedule(now + LOOKAHEAD, now);
  }

  schedule(until, now = 0) {
    if (!this.playing) return;
    // After a pause or a long hitch, pick up from here instead of rushing.
    if (this.next < now) this.next = now + 0.03;
    while (this.next < until) {
      if (this.step === 0) {
        const s = this.want ?? {};
        this.key = PLACE_KEY[(s.place ?? 0) % PLACE_KEY.length];
        if (!!s.danger !== this.danger) { this.danger = !!s.danger; this.bar = 0; }
      }
      if (this.enabled) this.#play(this.next);
      const bpm = BPM_CALM + (BPM_HOT - BPM_CALM) * (this.danger ? 1 : this.intensity * 0.6);
      this.next += 60 / bpm / 4;
      this.step = (this.step + 1) % STEPS;
      if (this.step === 0) this.bar = (this.bar + 1) % 8;
    }
  }

  #play(t) {
    const { step, intensity: I } = this;
    const six = 60 / BPM_CALM / 4;
    const chord = (this.danger ? DANGER : CALM)[this.bar];
    const part = (from, full) => clamp01((I - from) / (full - from));

    if (KICK[step]) this.#zabumba(t, KICK[step]);
    if (SLAP[step]) this.#slap(t, SLAP[step] * 0.5);
    this.#triangle(t, TRI[step] * (0.35 + 0.5 * I), step % 4 === 2);
    for (const [at, up, len] of BASS) if (at === step) this.#bass(t, chord[0] + up + this.key, len * six);

    const viola = part(0.12, 0.4);
    if (viola > 0.02) this.#viola(t, chord[PLUCK[step]] + this.key + (step === 8 ? 12 : 0), viola * (step % 4 ? 0.55 : 0.8));

    const flute = this.danger ? 1 : part(0.32, 0.6);
    if (flute > 0.02) {
      for (const [at, n, len] of (this.danger ? ALARM : TUNE)[this.bar]) if (at === step) this.#flute(t, n + this.key, len * six * 0.92, flute);
    }
    const snare = part(0.6, 0.95);
    if (snare > 0.02) this.#slap(t, snare * (step % 4 === 0 ? 0.5 : step % 2 ? 0.16 : 0.26));
  }

  // ------------------------------------------------------------- instruments

  #voice(stop, ...nodes) {
    // Let go of the graph as soon as a note is over.
    nodes[0].onended = () => { for (const n of nodes) n.disconnect(); };
    nodes[0].stop(stop);
  }

  #zabumba(t, v) {
    const o = this.ctx.createOscillator();
    const g = gain(this.ctx, SILENT);
    sweep(o.frequency, t, 128, 52, 0.09);
    ping(g.gain, t, v * 0.75, 0.004, 0.26);
    o.connect(g).connect(this.tone);
    o.start(t);
    this.#voice(t + 0.35, o, g);
  }

  #hiss(t, v, type, freq, q, decay) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const f = biquad(this.ctx, type, freq, q);
    const g = gain(this.ctx, SILENT);
    ping(g.gain, t, v, 0.001, decay);
    s.connect(f).connect(g).connect(this.tone);
    s.start(t, ((this.bar * STEPS + this.step) * 0.037) % 1);
    this.#voice(t + decay + 0.05, s, f, g);
  }

  #slap(t, v) { this.#hiss(t, v * 0.55, 'bandpass', 1900, 0.8, 0.07); }

  #triangle(t, v, open) { this.#hiss(t, v * 0.16, 'highpass', 8200, 2.5, open ? 0.13 : 0.03); }

  #bass(t, n, len) {
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = midi(n);
    const f = biquad(this.ctx, 'lowpass', 620, 1);
    const g = gain(this.ctx, SILENT);
    ping(g.gain, t, 0.5, 0.008, Math.max(0.12, len * 1.1));
    o.connect(f).connect(g).connect(this.tone);
    o.start(t);
    this.#voice(t + len * 1.1 + 0.1, o, f, g);
  }

  #viola(t, n, v) {
    // Two strings an octave apart, slightly out with each other.
    const g = gain(this.ctx, SILENT);
    const f = biquad(this.ctx, 'lowpass', 3000, 1.2);
    sweep(f.frequency, t, 4200, 700, 0.22);
    ping(g.gain, t, v * 0.15, 0.003, 0.3);
    f.connect(g).connect(this.tone);
    for (const [mult, cents] of [[1, -5], [2, 6]]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = midi(n) * mult;
      o.detune.value = cents;
      o.connect(f);
      o.start(t);
      this.#voice(t + 0.36, o, ...(mult === 2 ? [f, g] : []));
    }
  }

  #flute(t, n, len, v) {
    const o = this.ctx.createOscillator();
    o.type = this.danger ? 'square' : 'triangle';
    o.frequency.setValueAtTime(midi(n) * 0.985, t);
    o.frequency.exponentialRampToValueAtTime(midi(n), t + 0.04);
    const vib = this.ctx.createOscillator();
    vib.frequency.value = 5.4;
    const depth = gain(this.ctx, 0);
    depth.gain.setTargetAtTime(9, t + 0.12, 0.08);
    vib.connect(depth).connect(o.detune);
    const f = biquad(this.ctx, 'lowpass', this.danger ? 2100 : 3600, 0.8);
    const g = gain(this.ctx, SILENT);
    const peak = v * (this.danger ? 0.09 : 0.2);
    g.gain.setValueAtTime(SILENT, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.03);
    g.gain.setValueAtTime(peak, t + Math.max(0.04, len - 0.06));
    g.gain.exponentialRampToValueAtTime(SILENT, t + len + 0.08);
    o.connect(f).connect(g).connect(this.tone);
    o.start(t);
    vib.start(t);
    vib.stop(t + len + 0.1);
    this.#voice(t + len + 0.1, o, f, g, vib, depth);
  }

  dispose() {
    this.playing = false;
    for (const n of [this.tone, this.out, this.wet]) n.disconnect();
  }
}
