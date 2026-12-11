import { CatmullRomCurve3, Curve, Vector3 } from 'three';

/**
 * Where a J's-world bike is along its path and how fast it goes (design 2026-12-11 §3): pure functions of time shared by
 * the riding physics (bike-physics.ts), the render page and the server-side checks.
 */
type V3 = [number, number, number];

export interface BikeMotion {
  path: V3[];
  speed: { t: number; kmh: number }[];
  maxLeanDeg?: number;
  /** How J rides it in corners: in line with the bike, hanging off the inside, or upright pushing the bike down. */
  riderStyle?: 'inline' | 'hangoff' | 'leanout';
  /** Standing on its kickstand (no rider holding it). */
  parked?: boolean;
}

/** A scene object's bike block (path and speed may be left out when it is parked). */
export interface BikeBlock {
  path?: V3[];
  speed?: { t: number; kmh: number }[];
  maxLeanDeg?: number;
  riderStyle?: 'inline' | 'hangoff' | 'leanout';
  parked?: boolean;
}

const motions = new WeakMap<object, BikeMotion>();

/**
 * The motion of a scene object's bike: its own path and speed, or, parked without a path, a standstill at the object's
 * position facing its rotation's heading (yaw, degrees; 0 faces -Z). The same object for the same block, so the riding
 * physics caches by it.
 */
export function bikeMotion(o: { bike?: BikeBlock; transform: { position: V3; rotation?: V3 } }): BikeMotion {
  const b = o.bike!;
  const hit = motions.get(b);
  if (hit) return hit;
  let m: BikeMotion;
  if (b.path && b.speed) m = b as BikeMotion;
  else {
    const p = o.transform.position;
    const yaw = ((o.transform.rotation?.[1] ?? 0) * Math.PI) / 180;
    const path: V3[] = b.path ?? [p, [p[0] - Math.sin(yaw), p[1], p[2] - Math.cos(yaw)]];
    m = { ...b, path, speed: b.speed ?? [{ t: 0, kmh: 0 }] } as BikeMotion;
  }
  motions.set(b, m);
  return m;
}

const CURVE_PROBE_M = 0.5;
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
export function atEnd(b: BikeMotion, t: number): boolean {
  return bikeDistance(b, t) >= curveOf(b).length - 1e-6 && bikeSpeed(b, t) > 0;
}

/** Speed (m/s) the bike really has at t: the keyed speed, or 0 once it has reached the end of its path. */
export function speedAt(b: BikeMotion, t: number): number {
  return atEnd(b, t) ? 0 : bikeSpeed(b, t);
}

/** Acceleration (m/s²) averaged over the window before t. */
export function accelOver(b: BikeMotion, t: number, win: number): number {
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

/**
 * The ridden line through a bike's path points: a centripetal Catmull-Rom spline. An open spline's first and last
 * stretches are bent by the made-up points before the start and after the end; three.js puts them straight on from the
 * end chord, which makes a path that starts on a bend kink the wrong way first. Here they continue the parabola through
 * the three end points instead (2 points: straight on), and only the stretch between the real points is ridden.
 */
class BikeCurve extends Curve<Vector3> {
  private inner: CatmullRomCurve3;
  private t0: number;
  private t1: number;
  constructor(points: Vector3[]) {
    super();
    const n = points.length;
    const ext = (a: Vector3, b: Vector3, c?: Vector3) =>
      c ? a.clone().multiplyScalar(3).addScaledVector(b, -3).add(c) : a.clone().multiplyScalar(2).sub(b);
    const before = ext(points[0]!, points[1]!, points[2]);
    const after = ext(points[n - 1]!, points[n - 2]!, n > 2 ? points[n - 3] : undefined);
    this.inner = new CatmullRomCurve3([before, ...points, after], false, 'centripetal');
    this.t0 = 1 / (n + 1);
    this.t1 = n / (n + 1);
    this.arcLengthDivisions = Math.max(200, n * 12);
  }
  override getPoint(t: number, target = new Vector3()): Vector3 {
    return this.inner.getPoint(this.t0 + (this.t1 - this.t0) * Math.min(1, Math.max(0, t)), target);
  }
}

const cache = new WeakMap<BikeMotion, { curve: Curve<Vector3>; length: number }>();
export function curveOf(b: BikeMotion) {
  let c = cache.get(b);
  if (!c) {
    const curve = new BikeCurve(b.path.map((p) => new Vector3(...p)));
    c = { curve, length: curve.getLength() };
    cache.set(b, c);
  }
  return c;
}

export function yawAt(curve: Curve<Vector3>, u: number): number {
  const tan = curve.getTangentAt(Math.min(1, Math.max(0, u)));
  return Math.atan2(-tan.x, -tan.z);
}

/** Signed curvature (rad/m, + = turning left) at arc length s. */
export function curvature(b: BikeMotion, s: number): number {
  const { curve, length } = curveOf(b);
  if (length < 1e-6) return 0;
  const a = Math.max(0, s - CURVE_PROBE_M);
  const c = Math.min(length, s + CURVE_PROBE_M);
  if (c - a < 1e-6) return 0;
  let d = yawAt(curve, c / length) - yawAt(curve, a / length);
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return d / (c - a);
}

/**
 * Mean signed curvature (rad/m) over the stretch [s0, s1]: the heading change across it over its length. The riding
 * physics reads the lean from this over the next moment of travel, so a tiny wrong-way wiggle a spline makes where a
 * straight meets a bend (Catmull-Rom) does not tip the bike the wrong way first.
 */
export function meanCurvature(b: BikeMotion, s0: number, s1: number): number {
  const { curve, length } = curveOf(b);
  const a = Math.max(0, Math.min(s0, s1));
  const c = Math.min(length, Math.max(s0, s1));
  if (length < 1e-6 || c - a < 1e-6) return 0;
  let d = yawAt(curve, c / length) - yawAt(curve, a / length);
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return d / (c - a);
}

/** Road gradient at arc length s: rise over run (+ uphill in the direction of travel). */
export function gradient(b: BikeMotion, s: number): number {
  const { curve, length } = curveOf(b);
  if (length < 1e-6) return 0;
  const tan = curve.getTangentAt(Math.min(1, Math.max(0, s / length)));
  const run = Math.hypot(tan.x, tan.z);
  return run < 1e-9 ? 0 : tan.y / run;
}
