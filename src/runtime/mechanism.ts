import { beltLoop } from '../kit/belt.ts';
import type { Joint, MechanismDef, Q4, V3 } from '../kit/types.ts';

/**
 * The mechanism solver (design 2026-12-10 §2): pure functions of the crank angle, shared by the render page, scene
 * validation and the event list. Crank angle 0° = TDC at the start of the intake stroke; positive turns counter-clockwise
 * about the crank axis (+Z).
 */

export interface RpmKey {
  at: number;
  rpm: number;
}

const rad = (d: number) => (d * Math.PI) / 180;

/**
 * Crank angle in degrees at time t (unbounded): phase plus the exact integral of the rpm curve from t = 0. RPM is linear
 * between keys and constant before the first and after the last.
 */
export function crankAngleAt(keys: RpmKey[], t: number, phaseDeg = 0): number {
  if (!keys.length || t <= 0) return phaseDeg;
  const ks = [...keys].sort((a, b) => a.at - b.at);
  const rpmAt = (x: number) => rpmAtSorted(ks, x);
  const marks = [0, ...ks.map((k) => k.at).filter((a) => a > 0 && a < t), t];
  let revs = 0;
  for (let i = 1; i < marks.length; i++) revs += ((rpmAt(marks[i - 1]) + rpmAt(marks[i])) / 2) * (marks[i] - marks[i - 1]);
  return phaseDeg + (revs / 60) * 360;
}

function rpmAtSorted(ks: RpmKey[], x: number): number {
  if (x <= ks[0].at) return ks[0].rpm;
  for (let i = 1; i < ks.length; i++) {
    if (x <= ks[i].at) {
      const a = ks[i - 1];
      const b = ks[i];
      return b.at === a.at ? b.rpm : a.rpm + ((b.rpm - a.rpm) * (x - a.at)) / (b.at - a.at);
    }
  }
  return ks[ks.length - 1].rpm;
}

/** The on-screen rpm at time t (linear between keys, constant outside them; 0 with no keys). */
export function rpmAt(keys: RpmKey[], t: number): number {
  return keys.length ? rpmAtSorted([...keys].sort((a, b) => a.at - b.at), t) : 0;
}

/** The highest on-screen rpm between t0 and t1 (rpm is piecewise linear, so it peaks at an end or a key). */
export function maxRpmBetween(keys: RpmKey[], t0: number, t1: number): number {
  const times = [t0, t1, ...keys.map((k) => k.at).filter((a) => a > t0 && a < t1)];
  return Math.max(0, ...times.map((x) => rpmAt(keys, x)));
}

/** How far the piston has dropped from TDC at crank angle theta (exact crank-slider). */
export function pistonTravel(thetaDeg: number, strokeM: number, rodM: number): number {
  const r = strokeM / 2;
  const th = rad(thetaDeg);
  const s = r * Math.sin(th);
  return r + rodM - (r * Math.cos(th) + Math.sqrt(rodM * rodM - s * s));
}

/** The rod's swing from the cylinder axis, in degrees (positive while the crankpin is on the −X side). */
export function rodAngle(thetaDeg: number, strokeM: number, rodM: number): number {
  return (Math.asin(((strokeM / 2) * Math.sin(rad(thetaDeg))) / rodM) * 180) / Math.PI;
}

/**
 * Valve lift at a crank angle: 0 outside the window [openDeg, closeDeg] of the 720° cycle, a smooth sin² hump inside it
 * (zero slope at both ends, the full lift midway). The window may start below 0 or end past 720.
 */
export function valveLift(crankDeg: number, openDeg: number, closeDeg: number, liftM: number): number {
  const span = closeDeg - openDeg;
  if (span <= 0) return 0;
  const rel = (((crankDeg - openDeg) % 720) + 720) % 720;
  if (rel >= span) return 0;
  return liftM * Math.sin((Math.PI * rel) / span) ** 2;
}

export type Stroke = 'intake' | 'compression' | 'power' | 'exhaust';
export function strokeAt(crankDeg: number): Stroke {
  const c = ((crankDeg % 720) + 720) % 720;
  return c < 180 ? 'intake' : c < 360 ? 'compression' : c < 540 ? 'power' : 'exhaust';
}

export interface NodePose {
  position: V3;
  quaternion: Q4;
  scale: V3;
}

function axisAngle(axis: V3, deg: number): Q4 {
  const n = Math.hypot(...axis) || 1;
  const h = rad(deg) / 2;
  const s = Math.sin(h) / n;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)];
}

/** a ⊗ b (apply b, then a). */
function mul(a: Q4, b: Q4): Q4 {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const loops = new WeakMap<Joint, ReturnType<typeof beltLoop>>();

/** Local transforms of every jointed node at this crank angle, built on the definition's rest poses. */
export function solveMechanism(def: MechanismDef, crankDeg: number): Record<string, NodePose> {
  const out: Record<string, NodePose> = {};
  const lifts: Record<string, number> = {};
  const rest = (n: string) => def.rest[n];
  const pose = (n: string, p: Partial<NodePose>): NodePose =>
    (out[n] = { position: p.position ?? rest(n).position, quaternion: p.quaternion ?? rest(n).quaternion, scale: p.scale ?? rest(n).scale ?? [1, 1, 1] });
  for (const j of def.joints) {
    if (j.kind === 'valve') lifts[j.node] = valveLift(crankDeg, j.openDeg, j.closeDeg, j.liftM);
  }
  for (const j of def.joints) {
    switch (j.kind) {
      case 'rotate':
        pose(j.node, { quaternion: mul(axisAngle(j.axis, crankDeg * j.ratio + j.phaseDeg), rest(j.node).quaternion) });
        break;
      case 'piston':
        pose(j.node, { position: add(rest(j.node).position, j.axis, pistonTravel(crankDeg, j.strokeM, j.rodM)) });
        break;
      case 'conrod':
        pose(j.node, {
          position: add(rest(j.node).position, j.slideAxis, pistonTravel(crankDeg, j.strokeM, j.rodM)),
          quaternion: mul(axisAngle(j.crankAxis, -rodAngle(crankDeg, j.strokeM, j.rodM)), rest(j.node).quaternion),
        });
        break;
      case 'valve':
        pose(j.node, { position: add(rest(j.node).position, j.axis, lifts[j.node]) });
        break;
      case 'rocker':
        pose(j.node, { quaternion: mul(axisAngle(j.axis, (Math.atan((lifts[j.valve] ?? 0) / j.armM) * 180) / Math.PI), rest(j.node).quaternion) });
        break;
      case 'spring': {
        const s = (j.lengthM - (lifts[j.valve] ?? 0)) / j.lengthM;
        const n = Math.hypot(...j.axis) || 1;
        const base = rest(j.node).scale ?? [1, 1, 1];
        pose(j.node, { scale: [0, 1, 2].map((i) => base[i] * (1 + (s - 1) * Math.abs(j.axis[i] / n))) as V3 });
        break;
      }
      case 'chain': {
        let loop = loops.get(j);
        if (!loop) loops.set(j, (loop = beltLoop(j.drive, j.driven)));
        const travel = rad(crankDeg) * j.drive.radiusM;
        j.nodes.forEach((n, i) => {
          const b = loop.at(i * j.spacingM + travel);
          pose(n, { position: [b.x, b.y, j.drive.center[2]], quaternion: axisAngle([0, 0, 1], (b.angle * 180) / Math.PI) });
        });
        break;
      }
    }
  }
  return out;
}

export interface EventTime {
  name: string;
  time: number;
  index: number;
}

/** Every event of the mechanism between 0 and `duration`, in time order (index counts from 1 per event name). */
export function mechanismEvents(def: MechanismDef, keys: RpmKey[], duration: number, phaseDeg = 0): EventTime[] {
  const a0 = crankAngleAt(keys, 0, phaseDeg);
  const a1 = crankAngleAt(keys, duration, phaseDeg);
  const timeOf = (target: number): number => {
    let lo = 0;
    let hi = duration;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (crankAngleAt(keys, mid, phaseDeg) >= target - 1e-9) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  const out: EventTime[] = [];
  for (const e of def.events) {
    let n = Math.ceil((a0 - e.crankDeg - 1e-9) / e.periodDeg);
    let index = 1;
    for (let angle = e.crankDeg + n * e.periodDeg; angle <= a1 + 1e-9; n++, angle = e.crankDeg + n * e.periodDeg) {
      out.push({ name: e.name, time: angle <= a0 + 1e-9 ? 0 : timeOf(angle), index: index++ });
    }
  }
  return out.sort((a, b) => a.time - b.time || a.name.localeCompare(b.name));
}
