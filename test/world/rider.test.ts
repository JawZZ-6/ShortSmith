import { describe, expect, it } from 'vitest';
import { GENERIC_RIG } from '../../src/world/bike-motion.ts';
import { pelvisTarget, riderClipNames } from '../../src/world/rider.ts';

describe('rider placement', () => {
  it('hips sit 0.58 m behind the grips, above the seat', () => {
    expect(pelvisTarget(GENERIC_RIG)).toEqual([0, expect.closeTo(0.92, 6), expect.closeTo(0.28, 6)]);
  });
  it('a long seat does not push the hips back past 6 cm behind the seat point', () => {
    const rig = { ...GENERIC_RIG, points: { ...GENERIC_RIG.points, gripLeft: [-0.35, 1.05, 0] as [number, number, number], gripRight: [0.35, 1.05, 0] as [number, number, number] } };
    expect(pelvisTarget(rig)[2]).toBeCloseTo(0.36, 6);
  });
  it('clip names', () => {
    expect(riderClipNames(['b', 'a'])).toEqual(['idle', 'walk', 'ride-a-neutral', 'ride-a-tuck', 'ride-a-footdown', 'ride-b-neutral', 'ride-b-tuck', 'ride-b-footdown']);
  });
});
