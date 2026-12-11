/**
 * What an object rests on, for the gate's floating check (pure, so the page and Node tests share it).
 */

/** An axis-aligned world box. */
export interface RestBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** Gaps up to this count as touching (2 cm). */
export const TOUCH_M = 0.02;

/** A path motion lifts its object when any point goes above the object's own position (points are offsets). */
export function pathLifts(points: readonly (readonly number[])[]): boolean {
  return points.some((p) => p[1] > 0.005);
}

const overlapsXZ = (a: RestBox, b: RestBox, pad: number) =>
  b.minX < a.maxX + pad && b.maxX > a.minX - pad && b.minZ < a.maxZ + pad && b.maxZ > a.minZ - pad;

/**
 * Gap between the object's lowest point and what holds it up: the ground, a top it sits over, or a part it is mounted
 * in or on (its bottom lies within that part's height and the boxes touch). 0 means it rests on something.
 */
export function restGap(obj: RestBox, others: readonly RestBox[], groundY: number): number {
  const bottom = obj.minY;
  let support = groundY;
  for (const o of others) {
    // Mounted inside or bolted to the side: the other part spans the object's bottom and the boxes touch.
    if (overlapsXZ(obj, o, TOUCH_M) && o.minY <= bottom + TOUCH_M && o.maxY >= bottom) return 0;
    if (overlapsXZ(obj, o, 0) && o.maxY <= bottom + TOUCH_M) support = Math.max(support, o.maxY);
  }
  return Math.max(0, bottom - support);
}
