import type { Ease } from '../scene/schema.ts';

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

const BACK = 1.70158;
const BACK_IO = BACK * 1.525;
const SPRING_ZETA = 0.35;
const SPRING_OMEGA = 2 * Math.PI * 2.2;

function springRaw(x: number): number {
  const wd = SPRING_OMEGA * Math.sqrt(1 - SPRING_ZETA * SPRING_ZETA);
  const k = SPRING_ZETA * SPRING_OMEGA;
  return 1 - Math.exp(-k * x) * (Math.cos(wd * x) + (k / wd) * Math.sin(wd * x));
}
const SPRING_END = springRaw(1);

function bounceOut(x: number): number {
  const n = 7.5625;
  const d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
}

/**
 * Easing curves on [0,1] (input clamped). The cubic ones stay in [0,1]; back, elastic and spring overshoot on purpose
 * (animation principles: anticipation and overshoot-and-settle). All are closed-form, so frames are deterministic.
 */
export function ease(kind: Ease, x: number): number {
  const u = clamp01(x);
  switch (kind) {
    case 'linear':
      return u;
    case 'in':
      return u * u * u;
    case 'out':
      return 1 - (1 - u) ** 3;
    case 'inOut':
      return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
    case 'backIn':
      return (BACK + 1) * u * u * u - BACK * u * u;
    case 'backOut':
      return 1 + (BACK + 1) * (u - 1) ** 3 + BACK * (u - 1) ** 2;
    case 'backInOut':
      return u < 0.5
        ? ((2 * u) ** 2 * ((BACK_IO + 1) * 2 * u - BACK_IO)) / 2
        : ((2 * u - 2) ** 2 * ((BACK_IO + 1) * (u * 2 - 2) + BACK_IO) + 2) / 2;
    case 'elasticOut':
      return u === 0 ? 0 : u === 1 ? 1 : 2 ** (-10 * u) * Math.sin((u * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
    case 'bounceOut':
      return bounceOut(u);
    case 'spring':
      return springRaw(u) / SPRING_END;
  }
}

export interface Shape {
  /** Pull back this fraction of the move, the opposite way, at the start (0-0.5). */
  anticipation?: number;
  /** Pass the end by this fraction, then settle (0-0.5). */
  overshoot?: number;
}

/** Window of the move used by the anticipation pull-back, and by the overshoot settle. */
const ANTICIPATION_WINDOW = 0.3;
const OVERSHOOT_WINDOW = 0.3;

/** Eased progress with anticipation and overshoot; may go below 0 or above 1 inside the window, exactly 0 and 1 at its ends. */
export function shaped(kind: Ease, x: number, shape: Shape = {}): number {
  const u = clamp01(x);
  let v = ease(kind, u);
  const a = shape.anticipation ?? 0;
  if (a > 0 && u < ANTICIPATION_WINDOW) v -= a * Math.sin((Math.PI * u) / ANTICIPATION_WINDOW);
  const o = shape.overshoot ?? 0;
  if (o > 0 && u > 1 - OVERSHOOT_WINDOW) {
    const s = (u - (1 - OVERSHOOT_WINDOW)) / OVERSHOOT_WINDOW;
    v += o * Math.sin(Math.PI * s) * Math.exp(-1.0 * s) * 1.6;
  }
  return v;
}

export function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

/** Progress of t through [start, end], eased; clamps outside the window. */
export function progress(kind: Ease, t: number, start: number, end: number, shape?: Shape): number {
  if (!(end > start)) return t >= end ? 1 : 0;
  return shape ? shaped(kind, (t - start) / (end - start), shape) : ease(kind, (t - start) / (end - start));
}

/** Small deterministic PRNG (mulberry32) for seeded secondary motion. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
