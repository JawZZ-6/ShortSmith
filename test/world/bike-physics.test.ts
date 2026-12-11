// Riding physics checked against textbook numbers (the person, 2026-12-11: educational videos, accuracy must be spot on).
import { describe, expect, it } from 'vitest';
import { bikeState, GENERIC_RIG, type BikeMotion } from '../../src/world/bike-motion.ts';
import { MAX_ROLL_RATE } from '../../src/world/bike-physics.ts';
import type { BikeRig } from '../../src/world/rig.ts';

type V3 = [number, number, number];
const deg = (r: number) => (r * 180) / Math.PI;
const G = 9.81;

/**
 * Straight for `lead` metres heading −Z, then a right-hand arc of radius r through `turn` of a circle. Points are spaced
 * about evenly (~1 m): a path with 6 m gaps next to 1 m gaps bends the wrong way for a moment at the join (Catmull-Rom).
 */
function straightThenRight(lead: number, r: number, turn = 0.5, n = 120): V3[] {
  const pts: V3[] = [[0, 0, 0]];
  const m = Math.max(1, Math.round(lead));
  for (let i = 1; i <= m; i++) pts.push([0, 0, (-lead * i) / m]);
  for (let i = 1; i <= n; i++) {
    const a = (i / n) * turn * 2 * Math.PI;
    pts.push([r - r * Math.cos(a), 0, -lead - r * Math.sin(a)]);
  }
  return pts;
}
const rigWith = (physics: BikeRig['physics']): BikeRig => ({ ...GENERIC_RIG, physics: { ...GENERIC_RIG.physics, ...physics } });

describe('riding physics', () => {
  const steady: BikeMotion = { path: straightThenRight(40, 30, 0.6), speed: [{ t: 0, kmh: 50 }] };
  const inArc = 40 / (50 / 3.6) + 3; // seconds: 3 s into the arc

  it('steady 50 km/h on a 30 m radius: bike + rider lean 33.2° ± 0.2°', () => {
    expect(deg(bikeState(GENERIC_RIG, steady, inArc).combinedLean)).toBeCloseTo(33.24, 0);
    expect(Math.abs(deg(bikeState(GENERIC_RIG, steady, inArc).combinedLean) - 33.24)).toBeLessThan(0.2);
  });

  it('the bike leans more than the combined lean by the tyre-width term (t 0.06 m, h 0.6 m: 36.7° ± 0.3°)', () => {
    const rig = rigWith({ tyreCrownFrontM: 0.06, tyreCrownRearM: 0.06, cogHeightM: 0.6, riderStyle: 'inline' });
    expect(Math.abs(deg(bikeState(rig, steady, inArc).lean) - 36.74)).toBeLessThan(0.3);
  });

  it('hanging off leans the bike less than riding in line; sitting up and pushing it down leans it more', () => {
    const lean = (riderStyle: BikeMotion['riderStyle']) => bikeState(GENERIC_RIG, { ...steady, riderStyle }, inArc).lean;
    expect(lean('hangoff')).toBeLessThan(lean('inline') - (3 * Math.PI) / 180);
    expect(lean('leanout')).toBeGreaterThan(lean('inline') + (2 * Math.PI) / 180);
    expect(bikeState(GENERIC_RIG, { ...steady, riderStyle: 'hangoff' }, inArc).hang).toBeCloseTo(1, 3); // to the right
  });

  it('the bike leans before the path starts curving (lean leads the turn)', () => {
    const entry = 40 / (50 / 3.6);
    expect(deg(bikeState(GENERIC_RIG, steady, entry - 0.2).lean)).toBeGreaterThan(1);
    expect(deg(bikeState(GENERIC_RIG, steady, entry - 1).lean)).toBeLessThan(0.01);
  });

  it('countersteer: entering a right turn at 60 km/h the bar first turns left, then right', () => {
    const b: BikeMotion = { path: straightThenRight(60, 30), speed: [{ t: 0, kmh: 60 }] };
    const entry = 60 / (60 / 3.6);
    let firstLeft = -1;
    let firstRight = -1;
    for (let t = entry - 1; t < entry + 1; t += 1 / 120) {
      const s = bikeState(GENERIC_RIG, b, t);
      if (firstLeft < 0 && s.steer > (0.2 * Math.PI) / 180) firstLeft = t;
      if (firstRight < 0 && s.steer < (-0.2 * Math.PI) / 180) firstRight = t;
      expect(Math.abs(s.countersteer)).toBeLessThanOrEqual((2 * Math.PI) / 180 + 1e-9);
    }
    expect(firstLeft).toBeGreaterThan(0);
    expect(firstRight).toBeGreaterThan(firstLeft);
  });

  it('no countersteer at walking pace (below 10 km/h)', () => {
    const b: BikeMotion = { path: straightThenRight(5, 6), speed: [{ t: 0, kmh: 9 }] };
    for (let t = 0; t < 4; t += 0.05) expect(Math.abs(bikeState(GENERIC_RIG, b, t).countersteer)).toBe(0);
  });

  it('roll rate never above 60°/s, even flicking through an S-bend', () => {
    const s: V3[] = [[0, 0, 0], [0, 0, -30], [6, 0, -45], [0, 0, -60], [-6, 0, -75], [0, 0, -90], [0, 0, -150]];
    const b: BikeMotion = { path: s, speed: [{ t: 0, kmh: 70 }] };
    let worst = 0;
    for (let t = 0; t < 6; t += 1 / 60) worst = Math.max(worst, Math.abs(bikeState(GENERIC_RIG, b, t).rollRate));
    expect(worst).toBeLessThanOrEqual(MAX_ROLL_RATE + 1e-6);
    expect(deg(worst)).toBeGreaterThan(20); // it does roll hard
  });

  it('braking at 1 g compresses the fork more than at 0.5 g; it overshoots once a little and settles', () => {
    const brake = (g: number) => ({ path: [[0, 0, 0], [0, 0, -400]] as V3[], speed: [{ t: 0, kmh: 100 }, { t: 1, kmh: 100 }, { t: 1 + 100 / 3.6 / (g * G), kmh: 0 }] });
    const at = (g: number, t: number) => bikeState(GENERIC_RIG, brake(g), t).forkCompression;
    expect(at(1, 2.2)).toBeGreaterThan(at(0.5, 2.2) * 1.5);
    let peak = 0;
    for (let t = 1; t < 2.4; t += 1 / 120) peak = Math.max(peak, at(1, t));
    const settled = at(1, 2.6);
    expect(peak / settled).toBeGreaterThan(1.05);
    expect(peak / settled).toBeLessThan(1.4);
    expect(Math.abs(at(1, 2.7) - settled) / settled).toBeLessThan(0.05);
  });

  it('a 10% road slope pitches the bike 5.7° nose up', () => {
    const b: BikeMotion = { path: [[0, 0, 0], [0, 10, -100]], speed: [{ t: 0, kmh: 40 }] };
    const flat: BikeMotion = { path: [[0, 0, 0], [0, 0, -100]], speed: [{ t: 0, kmh: 40 }] };
    expect(deg(bikeState(GENERIC_RIG, b, 3).pitch - bikeState(GENERIC_RIG, flat, 3).pitch)).toBeCloseTo(-5.71, 1);
  });
});
