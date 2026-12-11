import { Quaternion, Vector3 } from 'three';
import type { BikeRig } from './rig.ts';
import { TYPICAL_SPECS } from './bike-specs.ts';
import { bikeSim } from './bike-physics.ts';
import { atEnd, bikeDistance, curveOf, speedAt, yawAt, type BikeMotion } from './bike-path.ts';

export { bikeDistance, bikeEndTime, bikeSpeed, type BikeMotion } from './bike-path.ts';

/**
 * How a J's-world bike moves (design 2026-12-11 §3): where it is on its path, and its lean, steering and suspension
 * from the riding physics (bike-physics.ts), as a function of time so drafts, previews and finals agree.
 * Axes: the bike faces −Z; heading is its yaw about +Y; lean + is to the rider's right; steer + turns left (yaw up);
 * pitch + is nose down. Shared by the server (lint) and the render page.
 */
type V3 = [number, number, number];

export interface BikeState {
  position: V3;
  heading: number;
  lean: number;
  leanClamped: boolean;
  steer: number;
  steerClamped: boolean;
  wheelFront: number;
  wheelRear: number;
  /** Fork slider travel along the fork (+ compressed), keeping the front tyre on the ground. */
  forkCompression: number;
  /** Rear wheel travel (+ up into the bike) and the swingarm's turn about its pivot that gives it (radians). */
  rearCompression: number;
  swingarm: number;
  pitch: number;
  /** Speed (m/s) and acceleration (m/s²) at this time. */
  speed: number;
  accel: number;
  /** Lean of the combined bike + rider centre of mass, roll rate (rad/s), the countersteer part of steer. */
  combinedLean: number;
  rollRate: number;
  countersteer: number;
  latG: number;
  longG: number;
  /** How far J's riding style is in place (− left, + right). */
  hang: number;
  /** The kickstand's turn about its hinge from the model as drawn (radians): 0 riding, down to the ground parked. */
  kickstand: number;
}

/** Typical figures for a mid-size bike, used where a scene is checked without the installed bike's rig.json. */
export const GENERIC_RIG: BikeRig = {
  wheelbaseM: 1.43,
  wheelRadiusFront: 0.3,
  wheelRadiusRear: 0.3,
  axleFront: [0, 0.3, -0.715],
  axleRear: [0, 0.3, 0.715],
  steerAxis: { origin: [0, 0.9, -0.45], dir: [0, 0.906, 0.423] },
  swingarmPivot: [0, 0.38, 0.16],
  forkTravelM: 0.12,
  points: { seat: [0, 0.82, 0.3], gripLeft: [-0.35, 1.05, -0.3], gripRight: [0.35, 1.05, -0.3], pegLeft: [-0.27, 0.32, 0.27], pegRight: [0.27, 0.32, 0.27] },
  groups: [],
  maxLeanDeg: 50,
  steerLockDeg: 35,
  physics: TYPICAL_SPECS,
};

export function bikeState(rig: BikeRig, b: BikeMotion, t: number): BikeState {
  const { curve, length } = curveOf(b);
  const dist = Math.min(bikeDistance(b, t), length);
  const u = length < 1e-6 ? 0 : dist / length;
  const p = length < 1e-6 ? new Vector3(...b.path[0]!) : curve.getPointAt(u);
  const heading = length < 1e-6 ? 0 : yawAt(curve, u);
  const ph = bikeSim(rig, b).sample(t);
  const rake = Math.acos(Math.min(1, Math.abs(new Vector3(...rig.steerAxis.dir).normalize().y)));
  const suspPitch = Math.atan((ph.front * Math.cos(rake) - ph.rear) / rig.wheelbaseM);
  const arm = Math.hypot(rig.axleRear[1] - rig.swingarmPivot[1], rig.axleRear[2] - rig.swingarmPivot[2]);
  return {
    position: [p.x, p.y, p.z],
    heading,
    lean: Math.abs(ph.lean) < 1e-12 ? 0 : ph.lean,
    leanClamped: ph.leanClamped,
    steer: atEnd(b, t) && Math.abs(ph.steer) < 1e-6 ? 0 : ph.steer,
    steerClamped: ph.steerClamped,
    wheelFront: dist / rig.wheelRadiusFront,
    wheelRear: dist / rig.wheelRadiusRear,
    forkCompression: forkFor(rig, suspPitch, ph.rear),
    rearCompression: ph.rear,
    swingarm: -Math.asin(Math.max(-1, Math.min(1, ph.rear / Math.max(arm, 0.1)))),
    pitch: suspPitch - ph.slope,
    speed: speedAt(b, t),
    accel: ph.longG * 9.81,
    combinedLean: ph.combinedLean,
    rollRate: ph.rollRate,
    countersteer: ph.countersteer,
    latG: ph.latG,
    longG: ph.longG,
    hang: ph.hang,
    kickstand: b.parked && rig.kickstand ? (kickstandAngle(rig, ph.lean) ?? 0) : 0,
  };
}

const kickCache = new WeakMap<BikeRig, Map<number, number | null>>();

/**
 * The kickstand's turn about its hinge that puts its foot on the ground with the bike leaned `lean` (radians, about the
 * tyres' crowns, unladen and level): the first turn, from the stand as drawn, at which the foot reaches the ground.
 * null when it never does (the stand is too short for that lean).
 */
export function kickstandAngle(rig: BikeRig, lean: number): number | null {
  const k = rig.kickstand;
  if (!k) return null;
  let byLean = kickCache.get(rig);
  if (!byLean) kickCache.set(rig, (byLean = new Map()));
  const key = Math.round(lean * 1e6);
  if (byLean.has(key)) return byLean.get(key)!;
  const specs = { ...TYPICAL_SPECS, ...rig.physics };
  const crown = (specs.tyreCrownFrontM + specs.tyreCrownRearM) / 2;
  const pivot = new Vector3(...k.pivot);
  const leg = new Vector3(...k.foot).sub(pivot);
  const hinge = new Vector3(...k.hinge).normalize();
  const tilt = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -lean);
  const c = new Vector3(0, crown, 0);
  const height = (a: number) => pivot.clone().add(leg.clone().applyAxisAngle(hinge, a)).sub(c).applyQuaternion(tilt).add(c).y;
  let found: number | null = null;
  const step = Math.PI / 180;
  for (let a = 0; a <= Math.PI; a += step) {
    if (height(a) <= 0) {
      let lo = Math.max(0, a - step);
      let hi = a;
      for (let i = 0; i < 40; i++) {
        const m = (lo + hi) / 2;
        if (height(m) <= 0) hi = m;
        else lo = m;
      }
      found = hi;
      break;
    }
  }
  byLean.set(key, found);
  return found;
}

/**
 * How far the fork slides (+ up into the bike, − out) so the front tyre stays on the ground while the chassis pitches
 * about the rear contact patch and drops by the rear suspension's travel, within the fork's travel.
 */
function forkFor(rig: BikeRig, pitch: number, rearDrop = 0): number {
  if (pitch === 0 && rearDrop === 0) return 0;
  const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -pitch);
  const rear = new Vector3(0, 0, rig.wheelbaseM / 2);
  const axle = new Vector3(...rig.axleFront).sub(rear).applyQuaternion(q);
  axle.y -= rearDrop;
  const dir = new Vector3(...rig.steerAxis.dir).normalize().applyQuaternion(q);
  const c = (rig.axleFront[1] - axle.y) / dir.y;
  return Math.max(-rig.forkTravelM, Math.min(rig.forkTravelM, c));
}

/**
 * The bike's root pose: heading (yaw), then lean about the tyres' contact line (the root sits on the ground), then pitch
 * about the rear contact patch (the rear suspension's travel lowering the chassis), so braking noses the chassis down
 * while both tyres stay on the ground.
 */
export function bikeRootPose(rig: BikeRig, b: BikeMotion, t: number): { position: V3; quaternion: [number, number, number, number]; state: BikeState } {
  const st = bikeState(rig, b, t);
  const yawLean = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 1, 0), st.heading)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -st.lean));
  const pitch = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -st.pitch);
  const rear = new Vector3(0, 0, rig.wheelbaseM / 2);
  const off = rear.clone().sub(rear.clone().applyQuaternion(pitch)).add(new Vector3(0, -st.rearCompression, 0)).applyQuaternion(yawLean);
  // Leaned over, the tyres roll on their round crowns: the bike turns about the crown's centre (t above the ground), so
  // the contact patch, which follows the path, moves to the inside of the bike's middle and the bike rises a little.
  const { specs } = bikeSim(rig, b);
  const crown = new Vector3(0, (specs.tyreCrownFrontM + specs.tyreCrownRearM) / 2, 0);
  off.add(crown.clone().sub(crown.clone().applyQuaternion(yawLean)));
  const q = yawLean.multiply(pitch);
  return { position: [st.position[0] + off.x, st.position[1] + off.y, st.position[2] + off.z], quaternion: [q.x, q.y, q.z, q.w], state: st };
}
