import { Quaternion } from 'three';

/** Baked physics data and its playback. Kept apart from bake.ts so the render page never bundles Rapier. */

/** Measured model size in metres (before the object's scale). */
export interface Size {
  w: number;
  h: number;
  d: number;
}

/** An impact between two bodies (or a body and "ground"); speed is the velocity change it caused, in m/s. */
export interface Contact {
  t: number;
  a: string;
  b: string;
  speed: number;
}

export interface PhysicsBake {
  version: 1;
  engine: string;
  fps: number;
  /** Poses per track: one per frame, frames = round(duration × fps) + 1 (frame 0 is t = 0). */
  frames: number;
  /** Dynamic bodies only: p is x,y,z per frame, q is x,y,z,w per frame. */
  tracks: Record<string, { p: number[]; q: number[] }>;
  contacts: Contact[];
  fellOut: { object: string; t: number }[];
}

/** Pose of a tracked body at time t, linearly interpolated between frames (quaternions slerped). */
export function trackPose(bake: PhysicsBake, id: string, t: number): { position: [number, number, number]; quaternion: Quaternion } | null {
  const tr = bake.tracks[id];
  if (!tr) return null;
  const f = Math.min(Math.max(t * bake.fps, 0), bake.frames - 1);
  const i0 = Math.floor(f);
  const i1 = Math.min(i0 + 1, bake.frames - 1);
  const a = f - i0;
  const p = tr.p;
  const q = tr.q;
  const position: [number, number, number] = [0, 1, 2].map((k) => p[i0 * 3 + k] + (p[i1 * 3 + k] - p[i0 * 3 + k]) * a) as [number, number, number];
  const q0 = new Quaternion(q[i0 * 4], q[i0 * 4 + 1], q[i0 * 4 + 2], q[i0 * 4 + 3]);
  const q1 = new Quaternion(q[i1 * 4], q[i1 * 4 + 1], q[i1 * 4 + 2], q[i1 * 4 + 3]);
  return { position, quaternion: a > 0 ? q0.slerp(q1, a) : q0 };
}
