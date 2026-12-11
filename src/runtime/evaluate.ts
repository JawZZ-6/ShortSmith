import { CatmullRomCurve3, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { bikeRootPose, bikeState, GENERIC_RIG } from '../world/bike-motion.ts';
import { bikeSim } from '../world/bike-physics.ts';
import { bikeMotion } from '../world/bike-path.ts';
import type { BikeRig } from '../world/rig.ts';
import type { CameraShot, Motion, Scene, SceneObject, Target, Vec3 } from '../scene/schema.ts';
import { lerp, mulberry32, progress } from './ease.ts';
import { trackPose, type PhysicsBake } from '../physics/track.ts';
import { aimWithHandheld, handheldOffset } from './camera-feel.ts';

type V3 = [number, number, number];
type Q4 = [number, number, number, number];

export interface ObjectFrame {
  position: V3;
  quaternion: Q4;
  scale: V3;
  opacity: number;
  /** Time in the primary (latest) clip. */
  clipTime?: number;
  /** Every clip playing now, with its time and blend weight (weights sum to 1). */
  clips?: { clip: string; time: number; weight: number }[];
}
export interface CameraFrame {
  position: V3;
  target: V3;
  fov: number;
  shot: string;
}
/** A transition in progress (see TransitionSchema). The renderer draws it; the camera already carries whip and zoom. */
export type TransitionFrame =
  /** Draw `other` (the outgoing shot's camera) under the main camera's view, which is mixed in at `mix` (0-1). */
  | { type: 'crossfade'; mix: number; other: CameraFrame }
  /** Fill the 3D view with `color` at `amount` (0-1). */
  | { type: 'dip'; amount: number; color: string }
  /** A fast pan: render with motion blur. strength 0-1. */
  | { type: 'whip'; strength: number };

export interface FrameState {
  time: number;
  objects: Record<string, ObjectFrame>;
  camera: CameraFrame;
  transition?: TransitionFrame;
}

/** Facts only the renderer knows after loading assets. Keyed by object id. */
export interface EvaluateContext {
  /** Length in seconds of each object's animation clip (single-clip objects; see clips). */
  clipDurations?: Record<string, number>;
  /** Per object, per clip: its length and, for locomotion clips, the distance one cycle covers (metres, at scale 1). */
  clips?: Record<string, Record<string, { duration: number; strideM?: number }>>;
  /** World-space vector from an object's origin (its base) to the point the camera should aim at. */
  focusOffsets?: Record<string, Vec3>;
  /** Baked rigid-body tracks (physics.json); a tracked object's position and rotation come from its track. */
  physics?: PhysicsBake;
  /** Per bike object: its installed bike's rig.json (GENERIC_RIG when absent, e.g. in server-side checks). */
  bikes?: Record<string, BikeRig>;
}

type PathMotion = Extract<Motion, { type: 'path' }>;
const curveCache = new WeakMap<PathMotion, CatmullRomCurve3>();

function curveOf(m: PathMotion): CatmullRomCurve3 {
  let curve = curveCache.get(m);
  if (!curve) {
    curve = new CatmullRomCurve3(m.points.map((p) => new Vector3(...p)), false, 'centripetal');
    curveCache.set(m, curve);
  }
  return curve;
}

/** Point at arc-length fraction u; beyond [0,1] (anticipation, overshoot) it continues along the end tangent. */
function pathPoint(m: PathMotion, u: number): Vector3 {
  if (m.points.length === 2) {
    const [a, b] = m.points;
    return new Vector3(lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u));
  }
  const curve = curveOf(m);
  if (u >= 0 && u <= 1) return curve.getPointAt(u); // arc-length parameterized
  const end = u < 0 ? 0 : 1;
  const over = u < 0 ? u : u - 1;
  return curve.getPointAt(end).addScaledVector(curve.getTangentAt(end), over * curve.getLength());
}

/** Direction of travel at arc-length fraction u (unit length; +X for a degenerate path). */
function pathTangent(m: PathMotion, u: number): Vector3 {
  const t =
    m.points.length === 2
      ? new Vector3(...m.points[1]).sub(new Vector3(...m.points[0]))
      : curveOf(m).getTangentAt(Math.min(1, Math.max(0, u)));
  return t.lengthSq() < 1e-12 ? new Vector3(1, 0, 0) : t.normalize();
}

/** Length of the path in metres. */
export function pathLength(m: PathMotion): number {
  if (m.points.length === 2) return new Vector3(...m.points[1]).distanceTo(new Vector3(...m.points[0]));
  return curveOf(m).getLength();
}

const pathShape = (m: PathMotion) => ({ anticipation: m.anticipation, overshoot: m.overshoot });

/** Yaw that turns the object's -Z front to face `dir` (horizontal part only). */
function yawTowards(dir: Vector3): Quaternion {
  if (dir.x * dir.x + dir.z * dir.z < 1e-12) return new Quaternion();
  return new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(-dir.x, -dir.z));
}

/** Follow-through after a path ends: damped rocking (2.5 Hz, ~1 s) about the axis across the final travel direction. */
function followThroughQuat(m: PathMotion, t: number): Quaternion | null {
  if (!m.followThrough || t <= m.to) return null;
  const dt = t - m.to;
  const angle = MathUtils.degToRad(m.followThrough) * Math.sin(2 * Math.PI * 2.5 * dt) * Math.exp(-4 * dt);
  const dir = pathTangent(m, 1);
  const axis = new Vector3(0, 1, 0).cross(dir);
  if (axis.lengthSq() < 1e-12) return null;
  return new Quaternion().setFromAxisAngle(axis.normalize(), angle);
}

type WobbleMotion = Extract<Motion, { type: 'wobble' }>;
const wobblePhases = new WeakMap<WobbleMotion, number[]>();

/** Seeded secondary motion: two sines per axis with seeded phases, enveloped by start/end and decay. */
function wobbleQuat(m: WobbleMotion, t: number): Quaternion | null {
  if (t < m.start || (m.end !== undefined && t > m.end)) return null;
  let phases = wobblePhases.get(m);
  if (!phases) {
    const rng = mulberry32(m.seed * 9973 + 17);
    phases = Array.from({ length: 6 }, () => rng() * 2 * Math.PI);
    wobblePhases.set(m, phases);
  }
  const dt = t - m.start;
  // Fade in over 0.1 s so the wobble never starts with a jump.
  const env = Math.min(1, dt / 0.1) * Math.exp(-m.decay * dt);
  const amp = MathUtils.degToRad(m.amplitude) * env;
  const w = 2 * Math.PI * m.frequency;
  const at = (i: number) => amp * (0.65 * Math.sin(w * dt + phases[2 * i]) + 0.35 * Math.sin(w * 1.73 * dt + phases[2 * i + 1]));
  const axes = m.axis === 'all' ? [0, 1, 2] : [{ x: 0, y: 1, z: 2 }[m.axis]];
  const e = [0, 0, 0];
  for (const i of axes) e[i] = at(i);
  return new Quaternion().setFromEuler(new Euler(e[0], e[1], e[2], 'XYZ'));
}

type SquashMotion = Extract<Motion, { type: 'squash' }>;

/** Squash factor k at t (y scales by 1-k): a fast squash, then a damped spring back that overshoots into a stretch. */
function squashAmount(m: SquashMotion, t: number): number {
  const s = (t - m.at) / m.duration;
  if (s <= 0 || s >= 1) return 0;
  if (s < 0.2) return m.amount * (1 - (1 - s / 0.2) ** 2);
  const r = (s - 0.2) / 0.8;
  return m.amount * Math.exp(-4 * r) * Math.cos(2 * Math.PI * 1.25 * r) * (1 - r);
}

const AXES = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) } as const;
const UP = new Vector3(0, 1, 0);

/** Quaternion that turns an object so its -Z forward faces `to` (camera convention). */
function faceTowards(from: Vector3, to: Vector3): Quaternion {
  if (from.distanceToSquared(to) < 1e-12) return new Quaternion();
  const m = new Matrix4().lookAt(from, to, UP);
  return new Quaternion().setFromRotationMatrix(m);
}

function baseScale(o: SceneObject): Vector3 {
  const s = o.transform.scale ?? 1;
  return typeof s === 'number' ? new Vector3(s, s, s) : new Vector3(...s);
}

const tuple3 = (v: Vector3): V3 => [v.x, v.y, v.z];

/** Crossfade between consecutive clips of an animation. */
export const CLIP_FADE = 0.25;

const arcCache = new WeakMap<PathMotion, Float64Array>();
const ARC_N = 256;

/** Horizontal (xz) distance along the path from u = 0 to u, signed; extrapolated past the ends. */
function pathArc(m: PathMotion, u: number): number {
  let table = arcCache.get(m);
  if (!table) {
    table = new Float64Array(ARC_N + 1);
    let prev = pathPoint(m, 0);
    for (let i = 1; i <= ARC_N; i++) {
      const p = pathPoint(m, i / ARC_N);
      table[i] = table[i - 1] + Math.hypot(p.x - prev.x, p.z - prev.z);
      prev = p;
    }
    arcCache.set(m, table);
  }
  if (u <= 0) return u * table[1] * ARC_N;
  if (u >= 1) return table[ARC_N] + (u - 1) * (table[ARC_N] - table[ARC_N - 1]) * ARC_N;
  const x = u * ARC_N;
  const i = Math.floor(x);
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}

/** Metres the object has travelled along its path by time t (0 without a path). */
function travelled(o: SceneObject, t: number): number {
  const m = o.motion?.find((x): x is PathMotion => x.type === 'path');
  return m ? pathArc(m, progress(m.ease, t, m.from, m.to, pathShape(m))) : 0;
}

/** The clips an animated object plays at time t: the current segment, fading in over the previous one. */
function animationClips(o: SceneObject, t: number, ctx: EvaluateContext): { clip: string; time: number; weight: number }[] {
  const a = o.animation!;
  const segs = [{ ...a, at: 0 }, ...(a.then ?? [])].sort((x, y) => x.at - y.at);
  const info = (clip: string) => ctx.clips?.[o.id]?.[clip] ?? (clip === a.clip && ctx.clipDurations?.[o.id] ? { duration: ctx.clipDurations[o.id] } : undefined);
  const s = baseScale(o).y;
  const timeIn = (seg: (typeof segs)[number]) => {
    const i = info(seg.clip);
    let ct: number;
    if (seg.matchSpeed && i?.strideM) ct = ((travelled(o, t) - travelled(o, seg.at)) / (i.strideM * s)) * i.duration;
    else ct = Math.max(0, t - seg.at) * seg.speed;
    const d = i?.duration;
    if (!d || d <= 0) return Math.max(0, ct);
    return seg.loop ? ((ct % d) + d) % d : Math.min(Math.max(0, ct), d);
  };
  let k = 0;
  for (let i = 0; i < segs.length; i++) if (segs[i].at <= t) k = i;
  const cur = segs[k];
  const fade = k > 0 ? Math.min(1, (t - cur.at) / CLIP_FADE) : 1;
  const w = fade * fade * (3 - 2 * fade);
  const out = [];
  if (w < 1) out.push({ clip: segs[k - 1].clip, time: timeIn(segs[k - 1]), weight: 1 - w });
  out.push({ clip: cur.clip, time: timeIn(cur), weight: w });
  return out.map((c) => ({ ...c, time: Math.round(c.time * 1e9) / 1e9 }));
}

/**
 * J on a bike that is ridden hanging off or leaning out: his riding clip blends towards that style's pose for the side
 * the bike leans to (ride-<slot>-hangoff-right ...), by how far the bike is leaned over (the bike's `hang`). Only when
 * his model has those poses (older installs do not).
 */
function withRidingStyle(scene: Scene, o: SceneObject, t: number, ctx: EvaluateContext, clips: { clip: string; time: number; weight: number }[]) {
  const hold = o.attach?.find((h) => h.from <= t && (h.until === undefined || t < h.until));
  const bike = hold && scene.objects.find((x) => x.id === hold.to);
  if (!bike?.bike) return clips;
  const rig = ctx.bikes?.[bike.id] ?? GENERIC_RIG;
  const style = bikeSim(rig, bikeMotion(bike)).style;
  if (style === 'inline') return clips;
  const hang = bikeState(rig, bikeMotion(bike), t).hang;
  if (Math.abs(hang) < 1e-4) return clips;
  const out = [];
  for (const c of clips) {
    const m = /^ride-(.+)-(neutral|tuck)$/.exec(c.clip);
    const pose = m && `ride-${m[1]}-${style}-${hang > 0 ? 'right' : 'left'}`;
    if (!pose || !ctx.clips?.[o.id]?.[pose]) {
      out.push(c);
      continue;
    }
    const w = Math.abs(hang);
    if (w < 1) out.push({ ...c, weight: c.weight * (1 - w) });
    out.push({ clip: pose, time: 0, weight: c.weight * w });
  }
  return out;
}

export function evaluateScene(scene: Scene, t: number, ctx: EvaluateContext = {}): FrameState {
  // Pass 1: position, scale, opacity (no motion depends on another object's rotation).
  const positions = new Map<string, Vector3>();
  const partial = new Map<string, { scale: Vector3; opacity: number }>();
  for (const o of scene.objects) {
    const base = new Vector3(...o.transform.position);
    const pos = base.clone();
    const scale = baseScale(o);
    let opacity = 1;
    const tracked = ctx.physics ? trackPose(ctx.physics, o.id, t) : null;
    if (tracked) pos.set(...tracked.position);
    // The path sets the position; every other motion adds to it, whatever the order in the list.
    for (const m of o.motion ?? []) {
      if (m.type === 'path') pos.copy(base).add(pathPoint(m, progress(m.ease, t, m.from, m.to, pathShape(m))));
    }
    for (const m of o.motion ?? []) {
      switch (m.type) {
        case 'bob':
          pos.y += m.amplitude * Math.sin((2 * Math.PI * t) / m.period);
          break;
        case 'scale':
          scale.multiplyScalar(lerp(m.from, m.to, progress(m.ease, t, m.start, m.end, { anticipation: m.anticipation, overshoot: m.overshoot })));
          break;
        case 'squash': {
          const k = squashAmount(m, t);
          if (k !== 0) {
            const side = 1 / Math.sqrt(1 - k);
            scale.multiply(new Vector3(side, 1 - k, side));
          }
          break;
        }
        case 'fade':
          opacity *= lerp(m.from, m.to, progress(m.ease, t, m.start, m.end));
          break;
      }
    }
    if (o.bike) pos.set(...bikeRootPose(ctx.bikes?.[o.id] ?? GENERIC_RIG, bikeMotion(o), t).position);
    positions.set(o.id, pos);
    partial.set(o.id, { scale, opacity });
  }

  const resolve = (target: Target): Vector3 => {
    if (typeof target !== 'string') return new Vector3(...target);
    const p = positions.get(target);
    if (!p) throw new Error(`unknown object "${target}"`);
    const off = ctx.focusOffsets?.[target];
    return off ? p.clone().add(new Vector3(...off)) : p.clone();
  };
  const objectPos = (id: string): Vector3 => {
    const p = positions.get(id);
    if (!p) throw new Error(`unknown object "${id}"`);
    return p.clone();
  };

  // Pass 2: orientation (lookAt replaces the base rotation; rotate motions spin on top).
  const objects: Record<string, ObjectFrame> = {};
  for (const o of scene.objects) {
    const pos = positions.get(o.id)!;
    const r = o.transform.rotation ?? [0, 0, 0];
    let q = new Quaternion().setFromEuler(new Euler(MathUtils.degToRad(r[0]), MathUtils.degToRad(r[1]), MathUtils.degToRad(r[2]), 'XYZ'));
    const tracked = ctx.physics ? trackPose(ctx.physics, o.id, t) : null;
    if (tracked) q = tracked.quaternion;
    for (const m of o.motion ?? []) {
      if (m.type === 'lookAt') {
        const target = typeof m.target === 'string' ? objectPos(m.target) : new Vector3(...m.target);
        q = faceTowards(pos, target);
      }
      if (m.type === 'path' && m.orient) {
        const u = Math.min(1, Math.max(0, progress(m.ease, t, m.from, m.to)));
        q = yawTowards(pathTangent(m, u)).multiply(q);
      }
    }
    for (const m of o.motion ?? []) {
      if (m.type === 'rotate') q.multiply(new Quaternion().setFromAxisAngle(AXES[m.axis], m.speed * t));
      if (m.type === 'path') {
        // World-space rocking, applied before the object's own rotation.
        const ft = followThroughQuat(m, t);
        if (ft) q.premultiply(ft);
      }
      if (m.type === 'wobble') {
        const wq = wobbleQuat(m, t);
        if (wq) q.multiply(wq);
      }
    }
    if (o.bike) {
      const bq = bikeRootPose(ctx.bikes?.[o.id] ?? GENERIC_RIG, bikeMotion(o), t).quaternion;
      q = new Quaternion(...bq);
    }
    const { scale, opacity } = partial.get(o.id)!;
    const frame: ObjectFrame = { position: tuple3(pos), quaternion: [q.x, q.y, q.z, q.w], scale: tuple3(scale), opacity };
    if (o.animation) {
      frame.clips = withRidingStyle(scene, o, t, ctx, animationClips(o, t, ctx));
      frame.clipTime = frame.clips[frame.clips.length - 1].time;
    }
    objects[o.id] = frame;
  }

  const { camera, transition } = evaluateCamera(scene, t, resolve, objectPos);
  return { time: t, objects, camera, ...(transition ? { transition } : {}) };
}

/** The shot active at t: the last one with from <= t (so at a boundary the later shot wins). */
export function shotAt(scene: Scene, t: number): CameraShot {
  let active = scene.camera[0];
  for (const c of scene.camera) if (c.from <= t) active = c;
  return active;
}

/** The camera of one shot at time t (t is clamped into the shot, so a shot "holds" its last frame after it ends). */
function shotCamera(
  c: CameraShot,
  t: number,
  resolve: (t: Target) => Vector3,
  objectPos: (id: string) => Vector3,
): { position: Vector3; target: Vector3; fov: number } {
  const local = Math.min(Math.max(t, c.from), c.to) - c.from;
  let position: Vector3;
  let target: Vector3;
  switch (c.type) {
    case 'static':
      position = new Vector3(...c.position);
      target = resolve(c.lookAt);
      if (c.push) {
        // A steady drift (no ease), so the camera is still moving when the shot cuts.
        const u = c.to > c.from ? local / (c.to - c.from) : 0;
        position.lerp(target, c.push * u);
      }
      break;
    case 'orbit': {
      target = resolve(c.target);
      const a = MathUtils.degToRad(c.angle) + c.speed * local;
      position = target.clone().add(new Vector3(Math.sin(a) * c.distance, c.height, Math.cos(a) * c.distance));
      break;
    }
    case 'dolly': {
      const u = progress(c.ease, t, c.from, c.to);
      position = new Vector3(...c.fromPos).lerp(new Vector3(...c.toPos), u);
      target = resolve(c.lookAt);
      break;
    }
    case 'follow':
      target = resolve(c.target);
      position = objectPos(c.target).add(new Vector3(...c.offset));
      break;
    case 'frame': {
      // Resolved into a static shot by the render page (it needs the model's geometry); elsewhere, a rough stand-in.
      target = resolve(c.object);
      const a = MathUtils.degToRad(c.angle);
      const e = MathUtils.degToRad(c.elevation);
      position = target.clone().add(new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).multiplyScalar(1.5));
      break;
    }
    case 'crane': {
      target = resolve(c.target);
      const h = lerp(c.fromHeight, c.toHeight, progress(c.ease, t, c.from, c.to));
      position = target.clone().add(new Vector3(0, h, c.distance));
      break;
    }
  }
  return { position, target, fov: c.fov };
}

const WHIP_ANGLE = Math.PI / 3;

/** Pans the aim from position by yaw (left/right) or pitch (up/down), in radians. */
function turnAim(position: Vector3, target: Vector3, direction: string, amount: number): Vector3 {
  if (direction === 'left' || direction === 'right') return aimWithHandheld(position, target, direction === 'right' ? -amount : amount, 0);
  return aimWithHandheld(position, target, 0, direction === 'up' ? amount : -amount);
}

function evaluateCamera(
  scene: Scene,
  t: number,
  resolve: (t: Target) => Vector3,
  objectPos: (id: string) => Vector3,
): { camera: CameraFrame; transition?: TransitionFrame } {
  const shots = scene.camera;
  const k = shots.indexOf(shotAt(scene, t));
  const finish = (c: CameraShot, cam: { position: Vector3; target: Vector3; fov: number }): CameraFrame => {
    let { position, target } = cam;
    if (c.handheld) {
      const h = handheldOffset(c.shot, t, c.handheld);
      position = position.clone().add(new Vector3(...h.position));
      target = aimWithHandheld(position, target, h.yaw, h.pitch);
    }
    return { position: tuple3(position), target: tuple3(target), fov: cam.fov, shot: c.shot };
  };
  const cam = shotCamera(shots[k], t, resolve, objectPos);
  let transition: TransitionFrame | undefined;

  // The transition into this shot (just after its cut), or into the next one (just before it).
  const into = shots[k].transition && k > 0 ? { next: k, tr: shots[k].transition! } : undefined;
  const nextTr = k + 1 < shots.length ? shots[k + 1].transition : undefined;
  const before = nextTr ? { next: k + 1, tr: nextTr } : undefined;
  for (const cand of [into, before]) {
    if (!cand || cand.tr.type === 'cut') continue;
    const { tr } = cand;
    const cutAt = shots[cand.next].from;
    const d = tr.duration;
    const half = d / 2;
    const after = t >= cutAt;
    if (tr.type === 'crossfade') {
      if (!after || t > cutAt + d) continue;
      const u = (t - cutAt) / d;
      const prev = shots[cand.next - 1];
      transition = { type: 'crossfade', mix: u * u * (3 - 2 * u), other: finish(prev, shotCamera(prev, t, resolve, objectPos)) };
    } else {
      if (Math.abs(t - cutAt) > half) continue;
      // 1 at the cut, 0 at the window's edges.
      const near = 1 - Math.abs(t - cutAt) / half;
      if (tr.type === 'dip') {
        transition = { type: 'dip', amount: near * near * (3 - 2 * near), color: tr.color ?? '#000000' };
      } else if (tr.type === 'whip') {
        const a = WHIP_ANGLE * Math.pow(near, 2);
        // Out of the old shot turning one way; the new shot arrives from the opposite side, still turning the same way.
        cam.target = turnAim(cam.position, cam.target, tr.direction, after ? -a : a);
        transition = { type: 'whip', strength: near };
      } else if (tr.type === 'zoom') {
        const z = Math.pow(near, 2);
        if (!after) cam.position.lerp(cam.target, 0.45 * z);
        cam.fov = cam.fov * (1 - 0.45 * z);
        transition = { type: 'whip', strength: near * 0.6 };
      }
    }
  }
  return { camera: finish(shots[k], cam), ...(transition ? { transition } : {}) };
}
