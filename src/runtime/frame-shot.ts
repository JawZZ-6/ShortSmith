/**
 * Frame shots (design 2026-12-10 quality gate §7): place the camera so an object fills a share of the tall frame's height,
 * centred in the free band (clear of the captions when asked). Pure: the render page passes the object's world points.
 */
import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import type { Vec3 } from '../scene/schema.ts';

/** Top of the safe area (the app's menu strip) and bottom (title and channel strip); see render/framing.ts SAFE. */
const SAFE_TOP = 0.08;
const SAFE_BOTTOM = 0.82;
/** The caption line's half height, plus a margin (fractions of the frame height). */
const CAPTION_HALF = 0.05;
const MAX_WIDTH = 0.9;

export interface FrameFitInput {
  points: Vec3[];
  /** Degrees about Y (0 = from +Z) and above the horizon. */
  angle: number;
  elevation: number;
  fov: number;
  aspect: number;
  fill: number;
  /** The caption line's height on screen (y down), when captions must stay clear. */
  captionY?: number;
}

/** Where the subject goes: its target height and the screen y (down) of its centre. */
export function frameBand(fill: number, captionY?: number): { height: number; centreY: number } {
  if (captionY === undefined) return { height: fill, centreY: 0.5 };
  const above = { top: SAFE_TOP, bottom: captionY - CAPTION_HALF };
  const below = { top: captionY + CAPTION_HALF, bottom: SAFE_BOTTOM };
  const band = above.bottom - above.top >= below.bottom - below.top ? above : below;
  return { height: Math.min(fill, band.bottom - band.top - 0.02), centreY: (band.top + band.bottom) / 2 };
}

function extents(cam: PerspectiveCamera, pts: Vector3[]): { x0: number; x1: number; y0: number; y1: number } {
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const v = new Vector3();
  for (const p of pts) {
    v.copy(p).project(cam);
    const sx = (v.x + 1) / 2;
    const sy = (1 - v.y) / 2;
    if (sx < x0) x0 = sx;
    if (sx > x1) x1 = sx;
    if (sy < y0) y0 = sy;
    if (sy > y1) y1 = sy;
  }
  return { x0, x1, y0, y1 };
}

/** The camera position and aim point for a frame shot. */
export function fitFrame(inp: FrameFitInput): { position: Vec3; lookAt: Vec3 } {
  const pts = inp.points.map((p) => new Vector3(...p));
  const centre = new Vector3();
  for (const p of pts) centre.add(p);
  centre.divideScalar(Math.max(1, pts.length));
  let radius = 0;
  for (const p of pts) radius = Math.max(radius, p.distanceTo(centre));
  radius = Math.max(radius, 1e-3);
  const a = MathUtils.degToRad(inp.angle);
  const e = MathUtils.degToRad(inp.elevation);
  const dir = new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  const { height, centreY } = frameBand(inp.fill, inp.captionY);
  const cam = new PerspectiveCamera(inp.fov, inp.aspect, 0.01, 1e5);
  const aim = centre.clone();
  const place = (d: number) => {
    cam.position.copy(aim).addScaledVector(dir, d);
    cam.lookAt(aim);
    return extents(cam, pts);
  };
  let d = radius * 2;
  for (let round = 0; round < 5; round++) {
    // Distance: the subject's height on screen shrinks as the camera backs off (bisection on a log scale).
    let lo = radius * 1.05;
    let hi = radius * 400;
    for (let k = 0; k < 40; k++) {
      const mid = Math.sqrt(lo * hi);
      const x = place(mid);
      const tooBig = x.y1 - x.y0 > height || x.x1 - x.x0 > MAX_WIDTH || x.y0 < 0 || x.x0 < 0 || x.x1 > 1 || x.y1 > 1;
      if (tooBig) lo = mid;
      else hi = mid;
    }
    d = hi;
    // Aim: shift so the subject's screen box is centred on centreY and across.
    const x = place(d);
    const up = new Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const right = new Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const half = Math.tan(MathUtils.degToRad(inp.fov) / 2) * d;
    const dy = ((x.y0 + x.y1) / 2 - centreY) * 2 * half;
    const dx = ((x.x0 + x.x1) / 2 - 0.5) * 2 * half * inp.aspect;
    aim.addScaledVector(up, -dy).addScaledVector(right, dx);
  }
  place(d);
  return { position: cam.position.toArray() as Vec3, lookAt: aim.toArray() as Vec3 };
}
