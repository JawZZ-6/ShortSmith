import { mulberry32 } from '../runtime/ease.ts';

/** Sample rate of every synthesized sound. */
export const SR = 48000;

export type SfxCategory = 'impact' | 'whoosh' | 'pop' | 'ui' | 'ambience' | 'foley';

/** The seed pack: sounds shortsmith synthesizes itself (CC0), installed into the SFX library when missing. */
export const SEED_SOUNDS: { id: string; name: string; category: SfxCategory; tags: string[] }[] = [
  { id: 'impact-soft', name: 'Soft impact', category: 'impact', tags: ['impact', 'thud', 'soft', 'land', 'drop', 'cushion'] },
  { id: 'impact-wood', name: 'Wooden knock', category: 'impact', tags: ['impact', 'wood', 'knock', 'block', 'hit', 'collide'] },
  { id: 'impact-heavy', name: 'Heavy boom', category: 'impact', tags: ['impact', 'heavy', 'boom', 'slam', 'crash', 'low'] },
  { id: 'whoosh-soft', name: 'Soft whoosh', category: 'whoosh', tags: ['whoosh', 'swish', 'transition', 'cut', 'air', 'soft'] },
  { id: 'whoosh-fast', name: 'Fast whoosh', category: 'whoosh', tags: ['whoosh', 'swoosh', 'fast', 'transition', 'cut', 'zip'] },
  { id: 'pop', name: 'Pop', category: 'pop', tags: ['pop', 'appear', 'bubble', 'spawn', 'cartoon'] },
  { id: 'click', name: 'Click', category: 'ui', tags: ['click', 'tick', 'ui', 'tap', 'type'] },
  { id: 'ding', name: 'Ding', category: 'ui', tags: ['ding', 'bell', 'chime', 'reveal', 'correct', 'success'] },
  { id: 'ambience-wind', name: 'Wind bed', category: 'ambience', tags: ['ambience', 'wind', 'outdoor', 'air', 'breeze', 'loop'] },
  { id: 'ambience-water', name: 'Water bed', category: 'ambience', tags: ['ambience', 'water', 'lake', 'pond', 'stream', 'loop'] },
  { id: 'ambience-room', name: 'Room tone', category: 'ambience', tags: ['ambience', 'room', 'indoor', 'studio', 'tone', 'loop'] },
];

const TAU = Math.PI * 2;

/** A biquad band-pass (constant 0 dB peak gain) whose centre can change every sample. */
function bandpass(q: number) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number, freq: number): number => {
    const w = (TAU * Math.min(freq, SR * 0.45)) / SR;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    const b0 = alpha / a0, b2 = -alpha / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - alpha) / a0;
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

/** One-pole low-pass. */
function lowpass(freq: number) {
  const a = Math.exp((-TAU * freq) / SR);
  let y = 0;
  return (x: number) => (y = (1 - a) * x + a * y);
}

function render(seconds: number, fn: (t: number, i: number) => number): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / SR, i);
  return out;
}

/** Scales to a peak of -1 dBFS and fades the last 5 ms (no click at the end). */
function finish(a: Float32Array, fadeIn = 0.001): Float32Array {
  let p = 0;
  for (const v of a) p = Math.max(p, Math.abs(v));
  const g = p > 0 ? 0.891 / p : 0;
  const fi = Math.round(fadeIn * SR), fo = Math.round(0.005 * SR);
  for (let i = 0; i < a.length; i++) {
    let e = g;
    if (i < fi) e *= i / fi;
    if (i > a.length - fo) e *= (a.length - i) / fo;
    a[i] *= e;
  }
  return a;
}

/** Makes an ambience bed loop seamlessly: renders 1 s extra and crossfades the tail into the head. */
function loopable(seconds: number, fn: (t: number, i: number) => number): Float32Array {
  const xf = SR;
  const raw = render(seconds + 1, fn);
  const out = raw.slice(0, seconds * SR);
  for (let i = 0; i < xf; i++) {
    const k = i / xf;
    out[i] = out[i] * Math.sin((k * Math.PI) / 2) + raw[seconds * SR + i] * Math.cos((k * Math.PI) / 2);
  }
  return out;
}

/**
 * Synthesizes a seed sound, deterministically for (kind, seed): mono Float32 at 48 kHz, peak -1 dBFS.
 * Ambience beds are 8 s and loop seamlessly.
 */
export function synthesize(kind: string, seed = 1): Float32Array {
  const rng = mulberry32((seed * 2654435761) ^ hash(kind));
  const noise = () => rng() * 2 - 1;
  switch (kind) {
    case 'impact-soft': {
      const lp = lowpass(700);
      const f0 = 85 + rng() * 15;
      return finish(render(0.5, (t) => lp(noise()) * Math.exp(-t / 0.05) * 2.5 + Math.sin(TAU * f0 * t) * Math.exp(-t / 0.1)));
    }
    case 'impact-wood': {
      const modes = [380, 920, 1650, 2700].map((f, k) => ({ f: f * (1 + (rng() - 0.5) * 0.08), d: [0.12, 0.07, 0.045, 0.025][k], a: [1, 0.6, 0.35, 0.2][k] }));
      const bp = bandpass(1.2);
      return finish(render(0.5, (t) => modes.reduce((s, m) => s + m.a * Math.sin(TAU * m.f * t) * Math.exp(-t / m.d), 0) + bp(noise(), 3000) * Math.exp(-t / 0.006) * 1.5));
    }
    case 'impact-heavy': {
      const lp = lowpass(380);
      let ph = 0;
      return finish(
        render(1.2, (t) => {
          ph += (TAU * (42 + 38 * Math.exp(-t / 0.08))) / SR;
          return Math.sin(ph) * Math.exp(-t / 0.32) + lp(noise()) * Math.exp(-t / 0.22) * 3;
        }),
      );
    }
    case 'whoosh-soft':
    case 'whoosh-fast': {
      const fast = kind === 'whoosh-fast';
      const len = fast ? 0.45 : 0.9;
      const [lo, hi] = fast ? [600, 3200] : [300, 1300];
      const bp = bandpass(fast ? 2.5 : 1.8);
      return finish(
        render(len, (t) => {
          const x = t / len;
          const env = Math.sin(Math.PI * x) ** 2;
          return bp(noise(), lo + (hi - lo) * Math.sin(Math.PI * x)) * env;
        }),
      );
    }
    case 'pop': {
      let ph = 0;
      const f1 = 850 + rng() * 150;
      return finish(
        render(0.25, (t) => {
          ph += (TAU * (300 + (f1 - 300) * Math.exp(-t / 0.012))) / SR;
          return Math.sin(ph) * Math.exp(-t / 0.05);
        }),
      );
    }
    case 'click': {
      const bp = bandpass(3);
      return finish(render(0.1, (t) => bp(noise(), 4500) * Math.exp(-t / 0.002) * 2 + Math.sin(TAU * 3000 * t) * Math.exp(-t / 0.008) * 0.5));
    }
    case 'ding': {
      const f = 1320 * (1 + (rng() - 0.5) * 0.01);
      return finish(render(1.5, (t) => (Math.sin(TAU * f * t) + 0.4 * Math.sin(TAU * f * 2.76 * t) * Math.exp(-t / 0.3) + 0.15 * Math.sin(TAU * f * 5.4 * t) * Math.exp(-t / 0.12)) * Math.exp(-t / 0.55)), 0.002);
    }
    case 'ambience-wind': {
      const bp = bandpass(0.9);
      const p1 = rng() * TAU, p2 = rng() * TAU;
      return finish(
        loopable(8, (t) => {
          const c = 380 + 220 * Math.sin(TAU * 0.13 * t + p1) + 90 * Math.sin(TAU * 0.37 * t + p2);
          const amp = 0.65 + 0.35 * Math.sin(TAU * 0.21 * t + p2);
          return bp(noise(), c) * amp;
        }),
      );
    }
    case 'ambience-water': {
      const lp = lowpass(500);
      const bp = bandpass(0.7);
      const drops: { at: number; f: number; a: number }[] = [];
      for (let k = 0; k < 40; k++) drops.push({ at: rng() * 9, f: 500 + rng() * 900, a: 0.15 + rng() * 0.3 });
      return finish(
        loopable(8, (t) => {
          let s = lp(noise()) * 1.4 + bp(noise(), 1200) * 0.25;
          for (const d of drops) {
            const dt = t - d.at;
            if (dt >= 0 && dt < 0.08) s += d.a * Math.sin(TAU * d.f * (1 + dt * 8) * dt) * Math.exp(-dt / 0.02);
          }
          return s;
        }),
      );
    }
    case 'ambience-room': {
      const lp = lowpass(260);
      const lp2 = lowpass(1800);
      return finish(loopable(8, (t) => lp(noise()) * 2 + lp2(noise()) * 0.08 + Math.sin(TAU * 60 * t) * 0.02));
    }
    default:
      throw new Error(`Unknown seed sound "${kind}" (known: ${SEED_SOUNDS.map((s) => s.id).join(', ')})`);
  }
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** A 16-bit PCM mono WAV. */
export function encodeWav(samples: Float32Array, sampleRate = SR): Buffer {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}
