import type { BikeRig } from './rig.ts';
import { resolveSpecs, type BikeSpecs } from './bike-specs.ts';
import { atEnd, bikeDistance, curvature, curveOf, gradient, meanCurvature, speedAt, type BikeMotion } from './bike-path.ts';

/**
 * Riding physics for J's-world bikes (the person, 2026-12-11: educational videos, so the riding must be physically
 * right). A deterministic simulation stepped at 240 Hz from t = 0 and cached per motion, so drafts, previews and
 * finals agree and any frame renders alone. Conventions (glTF, the bike faces −Z): lean + is to the rider's right,
 * steer + turns left, pitch + is nose down, curvature + turns left.
 *
 * - Lean: the combined bike + rider centre of mass leans atan(v²κ/g); the bike leans a little more for its tyres' width
 *   (asin(t·sin φ / (h − t))), less when the rider hangs off the inside and more when he sits up and pushes it down.
 *   The target is read LOOKAHEAD_S ahead on the path, so the bike is leaned by the time it reaches the curve, and the
 *   roll is limited in rate and acceleration (a real bike cannot flick from upright to full lean).
 * - Countersteer: while the roll accelerates into a turn the bar turns briefly the other way (≤ 2°, above 15 km/h).
 * - Steady steering: atan(L·κ) / cos(rake) at the bar.
 * - Suspension: load transfer under braking and acceleration and the extra load in a corner (1/cos φ), each end a
 *   spring-damper (1.8 Hz, damping ratio 0.35) inside its travel; chain-drive anti-squat keeps the rear nearly level
 *   when accelerating. A slope pitches the whole bike.
 * - Below 0.5 m/s a bike cannot balance: it leans its stopLeanDeg onto the rider's left foot; parked, it rests
 *   PARK_LEAN_DEG over on its kickstand.
 * - J's weight sinks the suspension by the bike's rider sag (from the model as drawn); a parked bike stands unladen.
 */

export const SIM_HZ = 240;
export const LOOKAHEAD_S = 0.35;
/** The shortest stretch the lean target averages the bend over (metres). */
export const LEAN_WINDOW_M = 2;
/**
 * Bends asking for less lean than this, or gentler than a 2 km radius, are ridden straight: riders don't steer for them,
 * and the spline makes such tiny wrong-way wiggles where a straight meets a bend.
 */
export const LEAN_DEADBAND = (0.5 * Math.PI) / 180;
export const STRAIGHT_CURVATURE = 1 / 2000;
export const MAX_ROLL_RATE = (60 * Math.PI) / 180;
export const MAX_ROLL_ACCEL = (300 * Math.PI) / 180;
const ROLL_T = 0.12;
const ROLL_ACCEL_T = 0.05;
const COUNTERSTEER_MAX = (2 * Math.PI) / 180;
const COUNTERSTEER_PER_ACCEL = COUNTERSTEER_MAX / MAX_ROLL_ACCEL;
const COUNTERSTEER_FROM = 10 / 3.6;
const COUNTERSTEER_FULL = 15 / 3.6;
const STOP_SPEED = 0.5;
/** How far a parked bike leans onto its kickstand (road bikes rest at about 8-12°); the stand swings down to meet it. */
export const PARK_LEAN_DEG = 10;
const SUSP_HZ = 1.8;
const SUSP_ZETA = 0.35;
/** Fork compression at 1 g of braking, as a share of its travel (sport bikes use most of their travel braking hard). */
const DIVE_AT_1G = 0.65;
/** Rear extension at 1 g of braking, and squat at 1 g of acceleration (chain anti-squat), as shares of rear travel. */
const REAR_LIFT_AT_1G = 0.3;
const REAR_SQUAT_AT_1G = 0.08;
const SAG = 0.3;
/**
 * Rider centre-of-mass offset from the bike's centre plane in a corner (+ towards the inside), m: what J's hang-off and
 * lean-out poses measure (rider recipe, body segment masses; the rider tests keep the two in step).
 */
export const STYLE_OFFSET = { inline: 0, hangoff: 0.15, leanout: -0.088 } as const;
/** Combined lean at which the rider's style is fully in place. */
const STYLE_FULL = (25 * Math.PI) / 180;
const G = 9.81;

export interface PhysicsSample {
  lean: number;
  rollRate: number;
  rollAccel: number;
  /** The lean target (before the roll limits) and whether the bike's lean limit cut it. */
  leanTarget: number;
  leanClamped: boolean;
  /** Lean of the combined bike + rider centre of mass (atan(v²κ/g) at the bike's own position). */
  combinedLean: number;
  steer: number;
  steerClamped: boolean;
  countersteer: number;
  /** Fork compression along the fork and rear wheel travel (vertical), m, from the model as drawn: + compressed (the
   * rider sag while J is aboard, plus braking dive, squat, cornering load), − extended. */
  front: number;
  rear: number;
  latG: number;
  longG: number;
  /** How far the rider's style is in place, − to the left, + to the right (0 riding in line). */
  hang: number;
  slope: number;
}

export interface BikeSim {
  specs: BikeSpecs;
  defaulted: string[];
  style: 'inline' | 'hangoff' | 'leanout';
  sample(t: number): PhysicsSample;
}

const sims = new WeakMap<BikeMotion, Map<BikeRig, BikeSim>>();

export function bikeSim(rig: BikeRig, motion: BikeMotion): BikeSim {
  let byRig = sims.get(motion);
  if (!byRig) sims.set(motion, (byRig = new Map()));
  let sim = byRig.get(rig);
  if (!sim) byRig.set(rig, (sim = makeSim(rig, motion)));
  return sim;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function makeSim(rig: BikeRig, b: BikeMotion): BikeSim {
  const { specs, defaulted } = resolveSpecs(rig.physics);
  const style = b.riderStyle ?? specs.riderStyle;
  const dt = 1 / SIM_HZ;
  const L = rig.wheelbaseM;
  const M = specs.massKg + specs.riderMassKg;
  const h = specs.cogHeightM;
  const tyre = (specs.tyreCrownFrontM + specs.tyreCrownRearM) / 2;
  const rake = (specs.rakeDeg * Math.PI) / 180;
  const lock = (rig.steerLockDeg * Math.PI) / 180;
  const max = ((b.maxLeanDeg ?? rig.maxLeanDeg) * Math.PI) / 180;
  const styleLean = Math.atan(((specs.riderMassKg * STYLE_OFFSET[style]) / M) / h);
  const stop = (specs.stopLeanDeg * Math.PI) / 180;
  // Parked: it rests on its kickstand, leaned PARK_LEAN_DEG towards the stand's side, from the first frame.
  const parkLean = b.parked ? ((rig.kickstand && rig.kickstand.pivot[0] > 0 ? 1 : -1) * PARK_LEAN_DEG * Math.PI) / 180 : 0;
  // J's weight sinks the suspension by the rider sag (not on a parked bike: he is off it).
  const sagF = b.parked ? 0 : specs.riderSagFrontM;
  const sagR = b.parked ? 0 : specs.riderSagRearM;
  const fTravel = rig.forkTravelM;
  const rTravel = specs.rearTravelM;
  const w0 = 2 * Math.PI * SUSP_HZ;
  const len = curveOf(b).length;

  /** Combined and bike lean for speed v on a bend of curvature k (rad/m, + left). */
  function leans(v: number, k: number): { combined: number; bike: number } {
    const combined = Math.atan((v * v * -k) / G);
    const sgn = Math.sign(combined);
    const a = Math.abs(combined);
    const tyreTerm = Math.asin(clamp((tyre * Math.sin(a)) / (h - tyre), -1, 1));
    const f = Math.min(1, a / STYLE_FULL);
    return { combined, bike: sgn * (a + tyreTerm - styleLean * f) };
  }

  const out: PhysicsSample[] = [];
  let lean = parkLean;
  let omega = 0;
  let xf = sagF;
  let vf = 0;
  let xr = sagR;
  let vr = 0;

  function step(i: number): PhysicsSample {
    const t = i * dt;
    const v = speedAt(b, t);
    const s = Math.min(bikeDistance(b, t), len);
    // Lean target, read ahead on the path.
    const ta = t + LOOKAHEAD_S;
    // The curvature is averaged over the stretch the bike covers in that moment (at least LEAN_WINDOW_M).
    const sAhead = Math.min(Math.max(bikeDistance(b, ta), s + LEAN_WINDOW_M), len);
    const kAhead = meanCurvature(b, s, sAhead);
    const ahead = leans(speedAt(b, ta), kAhead);
    let target = Math.abs(ahead.combined) < LEAN_DEADBAND || Math.abs(kAhead) < STRAIGHT_CURVATURE ? 0 : ahead.bike;
    if (b.parked) target = parkLean;
    else if (speedAt(b, ta) < STOP_SPEED) target += -stop * (1 - speedAt(b, ta) / STOP_SPEED);
    const clamped = Math.abs(target) > max;
    target = clamp(target, -max, max);
    // Roll: rate- and acceleration-limited.
    const want = clamp((target - lean) / ROLL_T, -MAX_ROLL_RATE, MAX_ROLL_RATE);
    const alpha = clamp((want - omega) / ROLL_ACCEL_T, -MAX_ROLL_ACCEL, MAX_ROLL_ACCEL);
    omega += alpha * dt;
    lean += omega * dt;
    // Steering at the bar: steady part from the path here, plus the countersteer while the roll accelerates.
    const k = len < 1e-6 || atEnd(b, t) ? 0 : curvature(b, s);
    const here = leans(v, k);
    const steady = Math.atan(L * k) / Math.cos(rake);
    const csFade = clamp((v - COUNTERSTEER_FROM) / (COUNTERSTEER_FULL - COUNTERSTEER_FROM), 0, 1);
    const counter = clamp(alpha * COUNTERSTEER_PER_ACCEL, -COUNTERSTEER_MAX, COUNTERSTEER_MAX) * csFade;
    const raw = steady + counter;
    const steer = clamp(raw, -lock, lock);
    // Suspension: load transfer and cornering load, springs and dampers inside the travel.
    const a1 = speedAt(b, t + dt);
    const a0 = speedAt(b, Math.max(0, t - dt));
    const along = clamp((a1 - a0) / (t + dt - Math.max(0, t - dt)), -2 * G, 2 * G);
    const g = along / G;
    // The cornering load comes from the turn (v²κ/g), not from the lean itself: a bike leaned at a standstill carries none.
    const corner = 1 / Math.cos(Math.min(Math.abs(here.combined), 1.2)) - 1;
    const fT = sagF - g * DIVE_AT_1G * fTravel + corner * SAG * fTravel;
    const rT = sagR + (g < 0 ? g * REAR_LIFT_AT_1G : g * REAR_SQUAT_AT_1G) * rTravel + corner * SAG * rTravel;
    vf += (w0 * w0 * (fT - xf) - 2 * SUSP_ZETA * w0 * vf) * dt;
    xf = clamp(xf + vf * dt, sagF - SAG * fTravel, Math.min(fTravel, sagF + (1 - SAG) * fTravel));
    vr += (w0 * w0 * (rT - xr) - 2 * SUSP_ZETA * w0 * vr) * dt;
    xr = clamp(xr + vr * dt, sagR - SAG * rTravel, Math.min(rTravel, sagR + (1 - SAG) * rTravel));
    return {
      lean,
      rollRate: omega,
      rollAccel: alpha,
      leanTarget: target,
      leanClamped: clamped,
      combinedLean: here.combined,
      steer,
      steerClamped: Math.abs(raw) > lock,
      countersteer: counter,
      front: xf,
      rear: xr,
      latG: (v * v * Math.abs(k)) / G,
      longG: g,
      // The rider moves his body with the bike's lean: fully off (or out) by STYLE_FULL of lean.
      hang: style === 'inline' ? 0 : Math.sign(lean) * Math.min(1, Math.abs(lean) / STYLE_FULL),
      slope: Math.atan(gradient(b, s)),
    };
  }

  return {
    specs,
    defaulted,
    style,
    sample(t: number): PhysicsSample {
      const x = Math.max(0, t) * SIM_HZ;
      const i = Math.floor(x);
      while (out.length <= i + 1) out.push(step(out.length));
      const p = out[i]!;
      const q = out[i + 1]!;
      const f = x - i;
      if (f < 1e-9) return p;
      const mix = (a: number, c: number) => a + (c - a) * f;
      return {
        ...p,
        lean: mix(p.lean, q.lean),
        rollRate: mix(p.rollRate, q.rollRate),
        steer: mix(p.steer, q.steer),
        countersteer: mix(p.countersteer, q.countersteer),
        front: mix(p.front, q.front),
        rear: mix(p.rear, q.rear),
        hang: mix(p.hang, q.hang),
        slope: mix(p.slope, q.slope),
      };
    },
  };
}

/** Drivetrain losses from crank to rear tyre (chain drive about 10%). */
export const DRIVE_EFFICIENCY = 0.9;
/** Drag area of a bike with its rider sitting up (Cd x frontal area, m²) and air density (kg/m³). */
export const DRAG_AREA_M2 = 0.5;
const AIR = 1.2;

/**
 * The limits a bike's figures set (for the motion checks), in g. Braking: the rear wheel lifts (a stoppie) once the
 * deceleration passes (centre of mass to front axle) / (its height), or the tyres slide past mu. Accelerating: the
 * front wheel lifts past (rear axle to centre of mass) / (its height), or the rear tyre spins past mu, or the power runs
 * out: power x drivetrain efficiency / (mass x speed), less the air drag.
 */
export function bikeLimits(specs: BikeSpecs, wheelbaseM: number) {
  const M = specs.massKg + specs.riderMassKg;
  // The centre of mass sits frontWeightShare of the wheelbase ahead of the rear axle.
  const fromRear = specs.frontWeightShare * wheelbaseM;
  const fromFront = wheelbaseM - fromRear;
  const drag = (v: number) => (0.5 * AIR * DRAG_AREA_M2 * v * v) / (M * G);
  const stoppie = fromFront / specs.cogHeightM;
  const wheelie = fromRear / specs.cogHeightM;
  return {
    /** Deceleration (g) at which the rear wheel lifts. */
    stoppieG: stoppie,
    /** The braking limit (g) and what ends it. */
    brakeG: Math.min(specs.mu, stoppie),
    brakeBy: stoppie < specs.mu ? 'the rear wheel lifts' : 'the tyres slide',
    /** Acceleration (g) at which the front wheel lifts. */
    wheelieG: wheelie,
    /** Acceleration (g) the power allows at speed v (m/s), after drag. */
    powerG: (v: number) => (specs.powerKw * 1000 * DRIVE_EFFICIENCY) / (M * Math.max(v, 1)) / G - drag(v),
    /** The acceleration limit (g) at speed v and what ends it. */
    accelAt(v: number): { g: number; by: string } {
      const p = (specs.powerKw * 1000 * DRIVE_EFFICIENCY) / (M * Math.max(v, 1)) / G - drag(v);
      if (p < Math.min(specs.mu, wheelie)) return { g: p, by: 'it runs out of power' };
      return wheelie < specs.mu ? { g: wheelie, by: 'the front wheel lifts' } : { g: specs.mu, by: 'the rear tyre spins' };
    },
    /** Top speed (m/s): where the power left after drivetrain losses equals the air drag. */
    topSpeed: Math.cbrt((specs.powerKw * 1000 * DRIVE_EFFICIENCY) / (0.5 * AIR * DRAG_AREA_M2)),
    mu: specs.mu,
  };
}
