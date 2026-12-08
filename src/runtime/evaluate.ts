import { CatmullRomCurve3, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import type { CameraShot, Motion, Scene, SceneObject, Target, Vec3 } from '../scene/schema.ts';
import { lerp, progress } from './ease.ts';

type V3 = [number, number, number];
type Q4 = [number, number, number, number];

export interface ObjectFrame {
  position: V3;
  quaternion: Q4;
  scale: V3;
  opacity: number;
  clipTime?: number;
}
export interface CameraFrame {
  position: V3;
  target: V3;
  fov: number;
  shot: string;
}
export interface FrameState {
  objects: Record<string, ObjectFrame>;
  camera: CameraFrame;
}

/** Facts only the renderer knows after loading assets. Keyed by object id. */
export interface EvaluateContext {
  /** Length in seconds of each object's animation clip. */
  clipDurations?: Record<string, number>;
  /** World-space vector from an object's origin (its base) to the point the camera should aim at. */
  focusOffsets?: Record<string, Vec3>;
}

type PathMotion = Extract<Motion, { type: 'path' }>;
const curveCache = new WeakMap<PathMotion, CatmullRomCurve3>();

function pathPoint(m: PathMotion, u: number): Vector3 {
  if (m.points.length === 2) {
    const [a, b] = m.points;
    return new Vector3(lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u));
  }
  let curve = curveCache.get(m);
  if (!curve) {
    curve = new CatmullRomCurve3(m.points.map((p) => new Vector3(...p)), false, 'centripetal');
    curveCache.set(m, curve);
  }
  return curve.getPointAt(u); // arc-length parameterized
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

export function evaluateScene(scene: Scene, t: number, ctx: EvaluateContext = {}): FrameState {
  // Pass 1: position, scale, opacity (no motion depends on another object's rotation).
  const positions = new Map<string, Vector3>();
  const partial = new Map<string, { scale: Vector3; opacity: number }>();
  for (const o of scene.objects) {
    const base = new Vector3(...o.transform.position);
    const pos = base.clone();
    const scale = baseScale(o);
    let opacity = 1;
    // The path sets the position; every other motion adds to it, whatever the order in the list.
    for (const m of o.motion ?? []) {
      if (m.type === 'path') pos.copy(base).add(pathPoint(m, progress(m.ease, t, m.from, m.to)));
    }
    for (const m of o.motion ?? []) {
      switch (m.type) {
        case 'bob':
          pos.y += m.amplitude * Math.sin((2 * Math.PI * t) / m.period);
          break;
        case 'scale':
          scale.multiplyScalar(lerp(m.from, m.to, progress(m.ease, t, m.start, m.end)));
          break;
        case 'fade':
          opacity *= lerp(m.from, m.to, progress(m.ease, t, m.start, m.end));
          break;
      }
    }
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
    for (const m of o.motion ?? []) {
      if (m.type === 'lookAt') {
        const target = typeof m.target === 'string' ? objectPos(m.target) : new Vector3(...m.target);
        q = faceTowards(pos, target);
      }
    }
    for (const m of o.motion ?? []) {
      if (m.type === 'rotate') q.multiply(new Quaternion().setFromAxisAngle(AXES[m.axis], m.speed * t));
    }
    const { scale, opacity } = partial.get(o.id)!;
    const frame: ObjectFrame = { position: tuple3(pos), quaternion: [q.x, q.y, q.z, q.w], scale: tuple3(scale), opacity };
    if (o.animation) {
      const d = ctx.clipDurations?.[o.id];
      const ct = Math.max(0, t);
      frame.clipTime = d && d > 0 ? (o.animation.loop ? ct % d : Math.min(ct, d)) : ct;
    }
    objects[o.id] = frame;
  }

  return { objects, camera: evaluateCamera(scene, t, resolve, objectPos) };
}

/** The shot active at t: the last one with from <= t (so at a boundary the later shot wins). */
export function shotAt(scene: Scene, t: number): CameraShot {
  let active = scene.camera[0];
  for (const c of scene.camera) if (c.from <= t) active = c;
  return active;
}

function evaluateCamera(
  scene: Scene,
  t: number,
  resolve: (t: Target) => Vector3,
  objectPos: (id: string) => Vector3,
): CameraFrame {
  const c = shotAt(scene, t);
  const local = Math.min(Math.max(t, c.from), c.to) - c.from;
  let position: Vector3;
  let target: Vector3;
  switch (c.type) {
    case 'static':
      position = new Vector3(...c.position);
      target = resolve(c.lookAt);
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
    case 'crane': {
      target = resolve(c.target);
      const h = lerp(c.fromHeight, c.toHeight, progress(c.ease, t, c.from, c.to));
      position = target.clone().add(new Vector3(0, h, c.distance));
      break;
    }
  }
  return { position: tuple3(position), target: tuple3(target), fov: c.fov, shot: c.shot };
}
