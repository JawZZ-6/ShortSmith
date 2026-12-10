import type { Reveal } from '../scene/schema.ts';
import { clamp01, ease } from './ease.ts';

/** How far a reveal is applied at time t: 0 before start, eased to 1 at end, eased back to 0 over `out`. */
export function revealAmount(r: Reveal, t: number): number {
  const span = (a: number, b: number) => (b > a ? ease(r.ease, clamp01((t - a) / (b - a))) : t >= a ? 1 : 0);
  if (t < r.start) return 0;
  if (!r.out || t <= r.out.start) return span(r.start, r.end);
  return 1 - span(r.out.start, r.out.end);
}
