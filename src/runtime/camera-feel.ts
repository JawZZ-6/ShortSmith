import { Vector3 } from 'three';
import type { Scene, Target } from '../scene/schema.ts';
import { ease, mulberry32 } from './ease.ts';
import { evaluateScene, type EvaluateContext, type FrameState } from './evaluate.ts';

/** Camera feel (craft addendum §8): handheld sway, focus pulls and motion-blur sampling. All deterministic. */

/** Largest handheld offsets at intensity 1. */
export const HANDHELD_MAX_POS = 0.015;
export const HANDHELD_MAX_ANGLE = (0.6 * Math.PI) / 180;

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const swayCache = new Map<string, { f: number[]; p: number[] }[]>();

/** Five channels (x, y, z, yaw, pitch) of smooth noise in [-1, 1]: three sines each, seeded by the key. */
function sway(key: string, t: number): number[] {
  let ch = swayCache.get(key);
  if (!ch) {
    const rng = mulberry32(fnv1a(key));
    ch = Array.from({ length: 5 }, () => ({ f: [0.23 + rng() * 0.2, 0.61 + rng() * 0.35, 1.3 + rng() * 0.6], p: [rng(), rng(), rng()].map((x) => x * 2 * Math.PI) }));
    swayCache.set(key, ch);
  }
  const w = [0.55, 0.3, 0.15];
  return ch.map((c) => w.reduce((s, wi, i) => s + wi * Math.sin(2 * Math.PI * c.f[i] * t + c.p[i]), 0));
}

/** Handheld offsets for a shot at time t: camera position (metres) and aim (radians), bounded by intensity. */
export function handheldOffset(key: string, t: number, intensity: number): { position: [number, number, number]; yaw: number; pitch: number } {
  if (intensity <= 0) return { position: [0, 0, 0], yaw: 0, pitch: 0 };
  const n = sway(key, t);
  const a = HANDHELD_MAX_POS * intensity;
  const r = HANDHELD_MAX_ANGLE * intensity;
  return { position: [n[0] * a, n[1] * a, n[2] * a], yaw: n[3] * r, pitch: n[4] * r };
}

/** Applies handheld aim to a camera: turns the look direction by yaw (around world up) and pitch. */
export function aimWithHandheld(position: Vector3, target: Vector3, yaw: number, pitch: number): Vector3 {
  const dir = target.clone().sub(position);
  const len = dir.length();
  if (len < 1e-9) return target.clone();
  dir.applyAxisAngle(new Vector3(0, 1, 0), yaw);
  const right = new Vector3().crossVectors(dir, new Vector3(0, 1, 0));
  if (right.lengthSq() > 1e-12) dir.applyAxisAngle(right.normalize(), pitch);
  return position.clone().add(dir);
}

function focusPoint(target: Target, state: FrameState, ctx: EvaluateContext): Vector3 {
  if (typeof target !== 'string') return new Vector3(...target);
  const o = state.objects[target];
  if (!o) throw new Error(`unknown focus object "${target}"`);
  const off = ctx.focusOffsets?.[target];
  return new Vector3(...o.position).add(off ? new Vector3(...off) : new Vector3());
}

/**
 * Depth-of-field focus distance at the state's time: the distance from the camera to the focus target. With focus
 * keys, focus eases (inOut) from the previous key's target to the current one over `pull` seconds.
 */
export function focusDistanceAt(scene: Scene, state: FrameState, ctx: EvaluateContext, t?: number): number {
  const dof = scene.post?.dof;
  if (!dof) return 0;
  const cam = new Vector3(...state.camera.position);
  const dist = (target: Target) => cam.distanceTo(focusPoint(target, state, ctx));
  if (typeof dof.focus === 'string') return dist(dof.focus);
  const time = t ?? state.time;
  const keys = dof.focus;
  let i = 0;
  for (let k = 0; k < keys.length; k++) if (keys[k].at <= time) i = k;
  const cur = keys[i];
  if (i === 0 || time >= cur.at + cur.pull) return dist(cur.target);
  return dist(keys[i - 1].target) + (dist(cur.target) - dist(keys[i - 1].target)) * ease('inOut', (time - cur.at) / cur.pull);
}

/**
 * Times to render and average for motion blur on frame i: N samples spread over the shutter (shutter/360 of a frame),
 * centred on the frame time, clamped to the shot active at the frame so no sample shows the other side of a cut.
 */
/** Below this much movement on screen during the shutter (pixels), blur is invisible and the sub-frames are skipped. */
export const BLUR_MIN_PX = 0.5;

/**
 * Largest on-screen movement (pixels, approximate) between two times: camera turn and travel, and each visible object's
 * travel and spin seen from the camera. Infinity when an animation clip advances (a character's limbs move).
 */
export function screenMotionPx(scene: Scene, a: FrameState, b: FrameState): number {
  const pxPerRad = scene.format.height / ((a.camera.fov * Math.PI) / 180);
  const p0 = new Vector3(...a.camera.position);
  const p1 = new Vector3(...b.camera.position);
  const d0 = new Vector3(...a.camera.target).sub(p0);
  const d1 = new Vector3(...b.camera.target).sub(p1);
  const reach = Math.max(0.1, d0.length());
  let rad = d0.clone().normalize().angleTo(d1.clone().normalize()) + p0.distanceTo(p1) / reach;
  if (Math.abs(a.camera.fov - b.camera.fov) > 1e-6) rad += (Math.abs(a.camera.fov - b.camera.fov) * Math.PI) / 180;
  for (const [id, fa] of Object.entries(a.objects)) {
    const fb = b.objects[id];
    if (!fb || (fa.opacity < 0.001 && fb.opacity < 0.001)) continue;
    const ca = fa.clips ?? [];
    const cb = fb.clips ?? [];
    if (ca.length !== cb.length || ca.some((c, k) => c.clip !== cb[k].clip || Math.abs(c.time - cb[k].time) > 1e-5)) return Infinity;
    const pa = new Vector3(...fa.position);
    const dist = Math.max(0.05, pa.distanceTo(p0));
    const dot = Math.min(1, Math.abs(fa.quaternion[0] * fb.quaternion[0] + fa.quaternion[1] * fb.quaternion[1] + fa.quaternion[2] * fb.quaternion[2] + fa.quaternion[3] * fb.quaternion[3]));
    const spin = 2 * Math.acos(dot);
    const radius = 0.5 * Math.max(...fa.scale.map(Math.abs));
    const grow = Math.max(...fa.scale.map((v, k) => Math.abs(v - fb.scale[k])));
    rad = Math.max(rad, (pa.distanceTo(new Vector3(...fb.position)) + spin * radius + grow) / dist);
  }
  return rad * pxPerRad;
}

export function blurSampleTimes(
  scene: Scene,
  frame: number,
  opts: { fps?: number; noBlur?: boolean; motionCheck?: EvaluateContext } = {},
): number[] {
  const fps = opts.fps ?? scene.format.fps;
  const t = frame / fps;
  const shutter = opts.noBlur ? 0 : (scene.post?.shutter ?? 0);
  const n = scene.post?.motionBlurSamples ?? 6;
  if (shutter <= 0 || n <= 1) return [t];
  let shot = scene.camera[0];
  for (const c of scene.camera) if (c.from <= t) shot = c;
  const lo = Math.max(0, shot.from);
  const hi = Math.min(scene.format.duration, shot.to) - 1e-6;
  const span = shutter / 360 / fps;
  const times = Array.from({ length: n }, (_, k) => Math.min(hi, Math.max(lo, t + ((k + 0.5) / n - 0.5) * span)));
  if (opts.motionCheck) {
    // Styles turn blur on for every shot; a still moment renders once instead of n times.
    const first = evaluateScene(scene, times[0], opts.motionCheck);
    const last = evaluateScene(scene, times[n - 1], opts.motionCheck);
    if (screenMotionPx(scene, first, last) < BLUR_MIN_PX) return [t];
  }
  return times;
}
