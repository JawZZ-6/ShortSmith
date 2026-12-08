import type { Ease } from '../scene/schema.ts';

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Cubic easing curves on [0,1]. */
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
  }
}

export function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

/** Progress of t through [start, end], eased; clamps outside the window. */
export function progress(kind: Ease, t: number, start: number, end: number): number {
  return end > start ? ease(kind, (t - start) / (end - start)) : t >= end ? 1 : 0;
}
