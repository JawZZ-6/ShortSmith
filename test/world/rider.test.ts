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
  it('with a seat profile, the hips go just in front of the dip of the rider part, not onto the pillion step (nor against the tank on a flat seat)', () => {
    // The real naked bike's profile (rig recipe 2): the rider part dips to 0.814 m at z 0.28, the pillion step rises behind.
    const seatProfile: [number, number][] = [[0.14, 0.85], [0.2, 0.82], [0.28, 0.814], [0.36, 0.826], [0.46, 0.865], [0.54, 0.892], [0.62, 0.902], [0.7, 0.915]];
    const p = pelvisTarget({ ...GENERIC_RIG, seatProfile });
    expect(p[2]).toBeCloseTo(0.21, 6); // middle of the stretch within 1 cm of the lowest (0.20-0.28), 3 cm ahead
    expect(p[1]).toBeCloseTo(0.914, 6);
  });
  it('clip names', () => {
    const poses = ['neutral', 'tuck', 'footdown', 'hangoff-right', 'hangoff-left', 'leanout-right', 'leanout-left'];
    expect(riderClipNames(['b', 'a'])).toEqual(['idle', 'walk', 'crouch', ...poses.map((p) => `ride-a-${p}`), ...poses.map((p) => `ride-b-${p}`), 'mount-a', 'dismount-a', 'mount-b', 'dismount-b']);
  });
});
