import { describe, expect, it } from 'vitest';
import { pathLifts, restGap, type RestBox } from '../../src/gate/rest.ts';

const box = (minX: number, maxX: number, minY: number, maxY: number, minZ = -0.1, maxZ = 0.1): RestBox => ({ minX, maxX, minY, maxY, minZ, maxZ });

describe('what an object rests on', () => {
  it('a path that lifts the object off its start exempts it, wherever the object stands', () => {
    // Path points are offsets from the object's own position: an object placed at y 1.2 on a shelf still "lifts" only
    // when a point goes up.
    expect(pathLifts([[0, 0, 0], [1, 0, 0]])).toBe(false);
    expect(pathLifts([[0, 0, 0], [0, 0.3, 0]])).toBe(true);
    expect(pathLifts([[0, -0.2, 0], [0, 0, 0]])).toBe(false);
  });

  it('measures the gap to the ground or to a top it sits over', () => {
    expect(restGap(box(-0.1, 0.1, 0.05, 0.3), [], 0)).toBeCloseTo(0.05);
    expect(restGap(box(-0.1, 0.1, 0.52, 0.8), [box(-0.5, 0.5, 0, 0.5)], 0)).toBeCloseTo(0.02);
  });

  it('a part mounted inside or on the side of another part is not floating', () => {
    const engine = box(-0.3, 0.3, 0, 0.6, -0.2, 0.2);
    // A spark plug sunk into the head: its bottom is inside the engine's box.
    expect(restGap(box(-0.02, 0.02, 0.5, 0.65), [engine], 0)).toBe(0);
    // A carburetor bolted to the side, its box just touching the engine's.
    expect(restGap(box(0.3, 0.5, 0.25, 0.45), [engine], 0)).toBe(0);
  });

  it('a part clear of everything beside it still floats', () => {
    const engine = box(-0.3, 0.3, 0, 0.6, -0.2, 0.2);
    expect(restGap(box(0.5, 0.7, 0.25, 0.45), [engine], 0)).toBeCloseTo(0.25);
  });
});
