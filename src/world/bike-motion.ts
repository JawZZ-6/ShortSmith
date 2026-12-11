import { CatmullRomCurve3, Quaternion, Vector3 } from 'three';
import type { BikeRig } from './rig.ts';
import { RIDER_OFFSETS } from './rider.ts';

/**
 * How a J's-world bike moves (design 2026-12-11 §3), as a pure function of time so drafts, previews and finals agree.
 * Axes: the bike faces −Z; heading is its yaw about +Y; lean + is to the rider's right; steer + turns left (yaw up);
 * pitch + is nose down. Shared by the server (lint) and the render page.
 */

type V3 = [number, number, number];
export interface BikeMotion {
  path: V3[];
  speed: { t: number; kmh: number }[];
  maxLeanDeg?: number;
}
export interface BikeState {
  position: V3;
  heading: number;
  lean: number;
  leanClamped: boolean;
  steer: number;
  steerClamped: boolean;
  wheelFront: number;
  wheelRear: number;
  forkCompression: number;
  pitch: number;
  /** Speed (m/s) and acceleration (m/s², smoothed) at this time. */
  speed: number;
  accel: number;
}

const G = 9.81;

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
};
const LEAN_EASE_S = 0.3;
const PITCH_EASE_S = 0.2;
const DIVE_M_PER_G = 0.09;
const CURVE_PROBE_M = 0.25;

const ms = (kmh: number) => kmh / 3.6;

/** Speed in m/s at t: linear between keys, held before the first and after the last. */
export function bikeSpeed(b: BikeMotion, t: number): number {
  const k = b.speed;
  if (t <= k[0]!.t) return ms(k[0]!.kmh);
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i]!.t) {
      const a = k[i - 1]!;
      const f = (t - a.t) / (k[i]!.t - a.t);
      return ms(a.kmh + (k[i]!.kmh - a.kmh) * f);
    }
  }
  return ms(k[k.length - 1]!.kmh);
}

/** Metres travelled from t = 0 to t (exact for the piecewise-linear speed). */
export function bikeDistance(b: BikeMotion, t: number): number {
  const k = b.speed;
  const pts = [0, ...k.map((x) => x.t).filter((x) => x > 0 && x < t), t].sort((a, c) => a - c);
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += ((bikeSpeed(b, pts[i - 1]!) + bikeSpeed(b, pts[i]!)) / 2) * (pts[i]! - pts[i - 1]!);
  return d;
}

/** True once the bike has run out of path: it stands still there, whatever the speed keys say. */
function atEnd(b: BikeMotion, t: number): boolean {
  return bikeDistance(b, t) >= curveOf(b).length - 1e-6 && bikeSpeed(b, t) > 0;
}

/** Speed (m/s) the bike really has at t: the keyed speed, or 0 once it has reached the end of its path. */
function speedAt(b: BikeMotion, t: number): number {
  return atEnd(b, t) ? 0 : bikeSpeed(b, t);
}

/** Acceleration (m/s²) averaged over the window before t. */
function accelOver(b: BikeMotion, t: number, win: number): number {
  const t0 = Math.max(0, t - win);
  if (t - t0 < 1e-9) return 0;
  return (speedAt(b, t) - speedAt(b, t0)) / (t - t0);
}

/** The time (s) the bike runs out of path while its speed keys still say it moves (within `until`), or null. */
export function bikeEndTime(b: BikeMotion, until: number): number | null {
  let lo = 0;
  let hi: number | null = null;
  for (let t = 0; t <= until + 1e-9; t += 0.1) {
    if (atEnd(b, t)) {
      hi = t;
      break;
    }
    lo = t;
  }
  if (hi === null) return null;
  let top: number = hi;
  const len = curveOf(b).length - 1e-6;
  for (let i = 0; i < 30; i++) {
    const m = (lo + top) / 2;
    if (bikeDistance(b, m) >= len) top = m;
    else lo = m;
  }
  return top;
}

const cache = new WeakMap<BikeMotion, { curve: CatmullRomCurve3; length: number }>();
function curveOf(b: BikeMotion) {
  let c = cache.get(b);
  if (!c) {
    const curve = new CatmullRomCurve3(b.path.map((p) => new Vector3(...p)), false, 'centripetal');
    c = { curve, length: curve.getLength() };
    cache.set(b, c);
  }
  return c;
}

function yawAt(curve: CatmullRomCurve3, u: number): number {
  const tan = curve.getTangentAt(Math.min(1, Math.max(0, u)));
  return Math.atan2(-tan.x, -tan.z);
}

/** Signed curvature (rad/m, + = turning left) at arc length s. */
function curvature(b: BikeMotion, s: number): number {
  const { curve, length } = curveOf(b);
  if (length < 1e-6) return 0;
  const a = Math.max(0, s - CURVE_PROBE_M);
  const c = Math.min(length, s + CURVE_PROBE_M);
  if (c - a < 1e-6) return 0;
  let d = yawAt(curve, c / length) - yawAt(curve, a / length);
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return d / (c - a);
}

/** Below this speed (m/s) a bike cannot balance: it leans onto the rider's left foot, fully at a standstill. */
const STOP_SPEED = 0.5;

function leanTarget(rig: BikeRig, b: BikeMotion, t: number, max: number): { lean: number; clamped: boolean } {
  const v = speedAt(b, t);
  const { length } = curveOf(b);
  const s = Math.min(bikeDistance(b, t), length);
  const stop = v < STOP_SPEED ? -((RIDER_OFFSETS.stopLeanDeg * Math.PI) / 180) * (1 - v / STOP_SPEED) : 0;
  const raw = Math.atan((v * v * -curvature(b, s)) / G) + stop;
  if (Math.abs(raw) > max) return { lean: Math.sign(raw) * max, clamped: true };
  return { lean: raw, clamped: false };
}

export function bikeState(rig: BikeRig, b: BikeMotion, t: number): BikeState {
  const { curve, length } = curveOf(b);
  const max = ((b.maxLeanDeg ?? rig.maxLeanDeg) * Math.PI) / 180;
  const dist = Math.min(bikeDistance(b, t), length);
  const u = length < 1e-6 ? 0 : dist / length;
  const p = length < 1e-6 ? new Vector3(...b.path[0]!) : curve.getPointAt(u);
  const heading = length < 1e-6 ? 0 : yawAt(curve, u);

  // Lean eases in and out: the mean of the target over the last LEAN_EASE_S seconds (no state, so any frame renders alone).
  let lean = 0;
  let clamped = false;
  const n = 7;
  for (let i = 0; i < n; i++) {
    const r = leanTarget(rig, b, Math.max(0, t - (LEAN_EASE_S * i) / (n - 1)), max);
    lean += r.lean / n;
    clamped ||= i === 0 && r.clamped;
  }
  if (Math.abs(lean) < 1e-12) lean = 0;
  const rawSteer = length < 1e-6 || atEnd(b, t) ? 0 : Math.atan(rig.wheelbaseM * curvature(b, dist));
  const lock = (rig.steerLockDeg * Math.PI) / 180;
  const steerClamped = Math.abs(rawSteer) > lock;
  const steer = steerClamped ? Math.sign(rawSteer) * lock : rawSteer;

  const a = accelOver(b, t, PITCH_EASE_S);
  const dive = a < 0 ? Math.min(rig.forkTravelM, (-a / G) * DIVE_M_PER_G) : 0;
  const squat = a > 0 ? Math.min(rig.forkTravelM, (a / G) * DIVE_M_PER_G) : 0;
  const pitch = Math.atan(dive / rig.wheelbaseM) - 0.5 * Math.atan(squat / rig.wheelbaseM);

  return {
    position: [p.x, p.y, p.z],
    heading,
    lean,
    leanClamped: clamped,
    steer,
    steerClamped,
    wheelFront: dist / rig.wheelRadiusFront,
    wheelRear: dist / rig.wheelRadiusRear,
    forkCompression: forkFor(rig, pitch),
    pitch,
    speed: speedAt(b, t),
    accel: a,
  };
}

/**
 * How far the fork slides (+ up into the bike, − out) so the front tyre stays on the ground while the chassis pitches
 * about the rear contact patch: it compresses under braking and extends under acceleration, within its travel.
 */
function forkFor(rig: BikeRig, pitch: number): number {
  if (pitch === 0) return 0;
  const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -pitch);
  const rear = new Vector3(0, 0, rig.wheelbaseM / 2);
  const axle = new Vector3(...rig.axleFront).sub(rear).applyQuaternion(q);
  const dir = new Vector3(...rig.steerAxis.dir).normalize().applyQuaternion(q);
  const c = (rig.axleFront[1] - axle.y) / dir.y;
  return Math.max(-rig.forkTravelM, Math.min(rig.forkTravelM, c));
}

/**
 * The bike's root pose: heading (yaw), then lean about the tyres' contact line (the root sits on the ground), then pitch
 * about the rear contact patch, so braking noses the chassis down while the rear tyre stays on the ground.
 */
export function bikeRootPose(rig: BikeRig, b: BikeMotion, t: number): { position: V3; quaternion: [number, number, number, number]; state: BikeState } {
  const st = bikeState(rig, b, t);
  const yawLean = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 1, 0), st.heading)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -st.lean));
  const pitch = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -st.pitch);
  const rear = new Vector3(0, 0, rig.wheelbaseM / 2);
  const off = rear.clone().sub(rear.clone().applyQuaternion(pitch)).applyQuaternion(yawLean);
  const q = yawLean.multiply(pitch);
  return { position: [st.position[0] + off.x, st.position[1] + off.y, st.position[2] + off.z], quaternion: [q.x, q.y, q.z, q.w], state: st };
}
