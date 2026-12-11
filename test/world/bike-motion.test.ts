import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { bikeRootPose, bikeState, bikeDistance } from '../../src/world/bike-motion.ts';
import { bikeMotion } from '../../src/world/bike-path.ts';
import type { BikeRig } from '../../src/world/rig.ts';
import { ObjectSchema } from '../../src/scene/schema.ts';

const rig: BikeRig = {
  wheelbaseM: 1.43, wheelRadiusFront: 0.3, wheelRadiusRear: 0.3, axleFront: [0, 0.3, -0.715], axleRear: [0, 0.3, 0.715],
  steerAxis: { origin: [0, 0.9, -0.45], dir: [0, 0.91, 0.42] }, swingarmPivot: [0, 0.38, 0.16], forkTravelM: 0.12,
  points: { seat: [0, 0.82, 0.3], gripLeft: [-0.35, 1.05, -0.3], gripRight: [0.35, 1.05, -0.3], pegLeft: [-0.27, 0.32, 0.27], pegRight: [0.27, 0.32, 0.27] },
  groups: [], maxLeanDeg: 50, steerLockDeg: 35,
};
const G = 9.81;

/** A circle of radius r in the ground plane, driven clockwise seen from above (a right-hand turn), as path points. */
function circle(r: number, n = 48, turns = 0.9): [number, number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / (n - 1)) * turns * 2 * Math.PI;
    return [r * Math.sin(a), 0, -r * Math.cos(a) + r] as [number, number, number];
  });
}

describe('bike motion', () => {
  it('the scene schema accepts a bike field', () => {
    const o = ObjectSchema.parse({ id: 'b', asset: 'lib:bike-naked', transform: { position: [0, 0, 0] }, bike: { path: [[0, 0, 0], [0, 0, -10]], speed: [{ t: 0, kmh: 36 }] } });
    expect(o.bike!.speed![0]!.kmh).toBe(36);
    expect(ObjectSchema.safeParse({ id: 'b', transform: { position: [0, 0, 0] }, bike: { path: [[0, 0, 0]], speed: [{ t: 0, kmh: 1 }] } }).success).toBe(false);
  });

  it('wheel turns distance / radius', () => {
    const bike = { path: [[0, 0, 0], [0, 0, -100]] as [number, number, number][], speed: [{ t: 0, kmh: 3.6 }] };
    const s = bikeState(rig, bike, 1); // 1 m/s for 1 s
    expect(bikeDistance(bike, 1)).toBeCloseTo(1, 9);
    expect(s.wheelFront).toBeCloseTo(1 / 0.3, 6);
    expect(s.wheelRear).toBeCloseTo(1 / 0.3, 6);
  });

  it('distance integrates a speed ramp', () => {
    const bike = { path: [[0, 0, 0], [0, 0, -100]] as [number, number, number][], speed: [{ t: 0, kmh: 0 }, { t: 2, kmh: 36 }] };
    expect(bikeDistance(bike, 2)).toBeCloseTo(10, 6); // average 5 m/s for 2 s
    expect(bikeDistance(bike, 3)).toBeCloseTo(20, 6); // then 10 m/s
  });

  it('straight path: no lean, no steer, faces along the path', () => {
    const s = bikeState(rig, { path: [[0, 0, 0], [10, 0, 0]], speed: [{ t: 0, kmh: 36 }] }, 0.5);
    expect(s.lean).toBeCloseTo(0, 6);
    expect(s.steer).toBeCloseTo(0, 6);
    expect(s.position[0]).toBeCloseTo(5, 3);
    // forward is -Z; heading turns it to +X: -sin(h) = 1
    expect(-Math.sin(s.heading)).toBeCloseTo(1, 5);
  });

  it('a right-hand circle of 20 m at 36 km/h: the bike + rider lean atan(v^2 / g r), the bike a little more for its tyres', () => {
    const s = bikeState(rig, { path: circle(20), speed: [{ t: 0, kmh: 36 }] }, 3);
    const want = Math.atan(100 / (20 * G));
    expect(Math.abs(s.combinedLean - want)).toBeLessThan(0.005); // the path is 48 points on the circle
    // Typical figures: tyre crown (0.06 + 0.09) / 2, centre of mass 0.62 m.
    const t = 0.075;
    const bike = want + Math.asin((t * Math.sin(want)) / (0.62 - t));
    expect(Math.abs(s.lean - bike)).toBeLessThan((0.5 * Math.PI) / 180);
    expect(s.lean).toBeGreaterThan(0);
    expect(s.steer).toBeLessThan(0); // steering into a right turn
    expect(s.leanClamped).toBe(false);
  });

  it('too fast for the corner: lean clamps at maxLeanDeg', () => {
    const s = bikeState(rig, { path: circle(20), speed: [{ t: 0, kmh: 150 }] }, 2);
    expect(s.lean).toBeCloseTo((50 * Math.PI) / 180, 3);
    expect(s.leanClamped).toBe(true);
    const tight = bikeState(rig, { path: circle(20), speed: [{ t: 0, kmh: 150 }], maxLeanDeg: 30 }, 2);
    expect(tight.lean).toBeCloseTo((30 * Math.PI) / 180, 3);
  });

  it('braking dives the fork, within its travel, and pitches the nose down', () => {
    const bike = { path: [[0, 0, 0], [0, 0, -100]] as [number, number, number][], speed: [{ t: 0, kmh: 36 }, { t: 2, kmh: 0 }] };
    const s = bikeState(rig, bike, 1);
    expect(s.forkCompression).toBeGreaterThan(0);
    expect(s.forkCompression).toBeLessThanOrEqual(rig.forkTravelM);
    expect(s.pitch).toBeGreaterThan(0);
    // Cruising, the fork only carries J's weight (the rider sag) and stays there.
    const cruise = bikeState(rig, { ...bike, speed: [{ t: 0, kmh: 36 }] }, 1);
    expect(cruise.forkCompression).toBeCloseTo(bikeState(rig, { ...bike, speed: [{ t: 0, kmh: 36 }] }, 3).forkCompression, 6);
    expect(s.forkCompression).toBeGreaterThan(cruise.forkCompression + 0.02);
    expect(s.pitch).toBeGreaterThan(cruise.pitch);
  });

  it("J's weight sinks the suspension by the bike's rider sag; parked, it stands as drawn", () => {
    const sagRig = { ...rig, physics: { ...rig.physics, riderSagFrontM: 0.07, riderSagRearM: 0.1 } };
    const straight = { path: [[0, 0, 0], [0, 0, -100]] as [number, number, number][], speed: [{ t: 0, kmh: 36 }] };
    const ridden = bikeState(sagRig, straight, 0);
    expect(ridden.rearCompression).toBeCloseTo(0.1, 6); // from the first frame: no settling bounce
    expect(bikeState(sagRig, straight, 2).rearCompression).toBeCloseTo(0.1, 6);
    const parked = bikeState(sagRig, { path: [[0, 0, 0], [0, 0, -1]], speed: [{ t: 0, kmh: 0 }], parked: true }, 1);
    expect(parked.rearCompression).toBeCloseTo(0, 6);
    expect(parked.forkCompression).toBeCloseTo(0, 6);
  });

  it('accelerating squats the rear: nose up', () => {
    const s = bikeState(rig, { path: [[0, 0, 0], [0, 0, -100]], speed: [{ t: 0, kmh: 0 }, { t: 3, kmh: 60 }] }, 1.5);
    expect(s.pitch).toBeLessThan(0);
    expect(s.forkCompression).toBeLessThan(0); // the fork extends so the front tyre stays down
  });

  it('standing still: no NaN, and the bike leans 8° onto the rider\'s left foot (a bike cannot balance at a standstill)', () => {
    const s = bikeState(rig, { path: circle(5), speed: [{ t: 0, kmh: 0 }] }, 2);
    for (const v of [s.lean, s.steer, s.heading, s.wheelFront, s.forkCompression, s.pitch, ...s.position]) expect(Number.isFinite(v)).toBe(true);
    expect((s.lean * 180) / Math.PI).toBeCloseTo(-8, 6); // lean + is to the right
  });

  it('a path whose two points coincide does not produce NaN', () => {
    const s = bikeState(rig, { path: [[1, 0, 1], [1, 0, 1]], speed: [{ t: 0, kmh: 20 }] }, 1);
    expect(s.position).toEqual([1, 0, 1]);
    expect(Number.isFinite(s.heading)).toBe(true);
  });

  it('stops at the end of the path', () => {
    const s = bikeState(rig, { path: [[0, 0, 0], [0, 0, -10]], speed: [{ t: 0, kmh: 36 }] }, 5);
    expect(s.position[2]).toBeCloseTo(-10, 3);
    expect(s.wheelFront).toBeCloseTo(10 / 0.3, 3);
  });

  it('reaching the end of the path stops the bike, leaned onto the left foot, without steering (skill example)', () => {
    const b = { path: [[0, 0, 0], [0, 0, -20], [8, 0, -32], [20, 0, -34]] as [number, number, number][], speed: [{ t: 0, kmh: 0 }, { t: 3, kmh: 45 }, { t: 5, kmh: 30 }] };
    for (const t of [7, 10]) {
      const s = bikeState(rig, b, t);
      expect(s.speed).toBe(0);
      expect((s.lean * 180) / Math.PI).toBeCloseTo(-8, 2);
      expect(Math.abs(s.steer)).toBeLessThan(1e-9);
    }
  });

  it('steering stops at the lock (35° unless the rig says otherwise)', () => {
    const b = { path: [[0, 0, 0], [0, 0, -3], [3, 0, -3]] as [number, number, number][], speed: [{ t: 0, kmh: 15 }] };
    let worst = 0;
    let clamped = false;
    for (let t = 0; t < 1.2; t += 0.05) {
      const s = bikeState(rig, b, t);
      worst = Math.max(worst, Math.abs(s.steer));
      clamped ||= s.steerClamped;
    }
    expect(worst).toBeLessThanOrEqual((35 * Math.PI) / 180 + 1e-9);
    expect(clamped).toBe(true);
  });

  describe('parked on its kickstand', () => {
    // A left-side stand folded back under the frame, as the naked bike's is drawn: hinge at the front end.
    const pivot = new Vector3(-0.13, 0.27, 0.12);
    const foot = new Vector3(-0.15, 0.26, 0.39);
    const leg = foot.clone().sub(pivot).normalize();
    const hinge = leg.clone().cross(new Vector3(-0.35, -1, 0).normalize()).normalize();
    const kRig: BikeRig = { ...rig, kickstand: { pivot: pivot.toArray(), foot: foot.toArray(), hinge: hinge.toArray() } };
    const parked = { path: [[0, 0, 0], [0, 0, -1]] as [number, number, number][], speed: [{ t: 0, kmh: 0 }], parked: true };

    it('a parked bike leans left onto its stand from the first frame, and the stand reaches the ground', () => {
      for (const t of [0, 1.5]) {
        const pose = bikeRootPose(kRig, parked, t);
        const lean = (pose.state.lean * 180) / Math.PI;
        expect(lean).toBeLessThan(-5);
        expect(lean).toBeGreaterThan(-15);
        expect(pose.state.kickstand).toBeGreaterThan(0.5);
        // The foot, turned about the hinge and carried by the bike's pose, is on the ground.
        const f = foot.clone().sub(pivot).applyAxisAngle(hinge, pose.state.kickstand).add(pivot);
        f.applyQuaternion(new Quaternion(...pose.quaternion)).add(new Vector3(...pose.position));
        expect(Math.abs(f.y)).toBeLessThan(0.005);
      }
    });

    it('a riding bike keeps its kickstand up', () => {
      expect(bikeState(kRig, { path: [[0, 0, 0], [0, 0, -50]], speed: [{ t: 0, kmh: 30 }] }, 1).kickstand).toBe(0);
    });

    it('a parked bike without a path stands at its position facing its heading', () => {
      const o = ObjectSchema.parse({ id: 'b', asset: 'lib:bike-naked', transform: { position: [2, 0, 3], rotation: [0, 90, 0] }, bike: { parked: true } });
      const st = bikeState(kRig, bikeMotion(o), 1);
      expect(st.position[0]).toBeCloseTo(2, 6);
      expect(st.position[2]).toBeCloseTo(3, 6);
      expect(st.heading).toBeCloseTo(Math.PI / 2, 3);
      expect(ObjectSchema.safeParse({ ...o, bike: { parked: true, speed: [{ t: 0, kmh: 10 }] } }).success).toBe(false);
      expect(ObjectSchema.safeParse({ ...o, bike: { speed: [{ t: 0, kmh: 10 }] } }).success).toBe(false);
    });
  });
});
