import { PerspectiveCamera, Vector3 } from 'three';
import { evaluateScene } from '../runtime/evaluate.ts';
import { bikeEndTime, bikeSpeed, bikeState, GENERIC_RIG } from '../world/bike-motion.ts';
import { clipAt } from '../world/ride.ts';
import type { CameraShot, Scene } from './schema.ts';

/**
 * Motion and editing checks (warnings, not errors): the things that make a short feel like a slideshow or jar the
 * viewer. Each message says what to change.
 */
export interface MotionWarning {
  path: string;
  message: string;
}

/** A shot that does not move: a static shot without push or handheld. */
function isStill(c: CameraShot): boolean {
  return (c.type === 'static' || c.type === 'frame') && !c.push && !c.handheld;
}

const SLIDESHOW_SHARE = 0.35;
const MAX_BRAKE_G = 1.1;
const MAX_ACCEL_G = 0.8;

/** Bikes (J's world): corners too tight for the speed, and speed changes no motorbike can make. */
function bikeWarnings(scene: Scene, add: (path: string, message: string) => void): void {
  scene.objects.forEach((o, i) => {
    if (!o.bike) return;
    const b = o.bike;
    const keys = b.speed;
    for (let k = 1; k < keys.length; k++) {
      const a = (keys[k]!.kmh - keys[k - 1]!.kmh) / 3.6 / (keys[k]!.t - keys[k - 1]!.t) / 9.81;
      const at = `${+keys[k - 1]!.t.toFixed(2)}s`;
      if (a < -MAX_BRAKE_G) add(`objects[${i}].bike.speed[${k}]`, `speed change on ${o.id} at ${at} is faster than a motorbike can brake (> ${MAX_BRAKE_G} g): give it more time`);
      if (a > MAX_ACCEL_G) add(`objects[${i}].bike.speed[${k}]`, `speed change on ${o.id} at ${at} is faster than a motorbike can accelerate (> ${MAX_ACCEL_G} g): give it more time`);
    }
    const max = b.maxLeanDeg ?? GENERIC_RIG.maxLeanDeg;
    let lean = false;
    let steer = false;
    for (let t = 0; t <= scene.format.duration + 1e-9; t += 0.1) {
      const st = bikeState(GENERIC_RIG, b, t);
      if (st.leanClamped && !lean) {
        lean = true;
        add(`objects[${i}].bike`, `lean clamped at ${max}° on ${o.id} at ${+t.toFixed(1)}s: slow down or widen the corner`);
      }
      if (st.steerClamped && !steer) {
        steer = true;
        add(`objects[${i}].bike`, `steering on ${o.id} at ${+t.toFixed(1)}s needs more than ${GENERIC_RIG.steerLockDeg}° of lock: widen the corner`);
      }
    }
    const end = bikeEndTime(b, scene.format.duration);
    if (end !== null) {
      const kmh = Math.round(bikeSpeed(b, end) * 3.6);
      add(`objects[${i}].bike.path`, `${o.id} reaches the end of its path at ${+end.toFixed(1)}s still doing ${kmh} km/h: lengthen the path or slow to 0 km/h by then`);
    }
  });
}
const HANDS_OFF_DEG = 8;

/** J on a bike: bars turned further than his fitted pose allows, or a foot down while moving. */
function rideWarnings(scene: Scene, add: (path: string, message: string) => void): void {
  const { duration } = scene.format;
  scene.objects.forEach((o, i) => {
    (o.attach ?? []).forEach((h, k) => {
      const bike = scene.objects.find((x) => x.id === h.to);
      if (!bike?.bike) return;
      let hands = false;
      let foot = false;
      for (let t = h.from; t < Math.min(h.until ?? duration, duration) + 1e-9; t += 0.1) {
        const clip = clipAt(o, t);
        if (!clip?.startsWith('ride-')) continue;
        const st = bikeState(GENERIC_RIG, bike.bike, t);
        if (!hands && Math.abs(st.steer) > (HANDS_OFF_DEG * Math.PI) / 180) {
          hands = true;
          add(`objects[${i}].attach[${k}]`, `J's hands leave the grips when ${bike.id} turns its bars past ${HANDS_OFF_DEG}° at ${+t.toFixed(1)}s: widen the turn or ride it faster`);
        }
        if (!foot && clip.endsWith('-footdown') && st.speed > 3 / 3.6) {
          foot = true;
          add(`objects[${i}].animation`, `J has a foot down on ${bike.id} at ${+t.toFixed(1)}s while it moves: use neutral until it stops`);
        }
      }
    });
  });
}
const POP_SECONDS = 0.08;
const CUT_MARGIN = 0.1;

export function motionWarnings(scene: Scene): MotionWarning[] {
  const out: MotionWarning[] = [];
  const add = (path: string, message: string) => out.push({ path, message });
  const { duration } = scene.format;
  const shots = scene.camera;
  bikeWarnings(scene, add);
  rideWarnings(scene, add);

  // 1. Slideshow: too much of the video is held on a frozen camera.
  const still = shots.filter(isStill);
  const stillTime = still.reduce((s, c) => s + (c.to - c.from), 0);
  if (shots.length >= 3 && stillTime / duration > SLIDESHOW_SHARE) {
    add(
      'camera',
      `${still.length} of ${shots.length} shots (${Math.round((100 * stillTime) / duration)}% of the video) hold a frozen camera, ` +
        'so it plays like a slideshow. Give held shots a slow push (static "push": 0.05-0.1) or handheld 0.2-0.4, or use a ' +
        'dolly, orbit or crane.',
    );
  }

  // 2. Still-to-still hard cuts.
  for (let i = 1; i < shots.length; i++) {
    const a = shots[i - 1];
    const b = shots[i];
    const hard = !b.transition || b.transition.type === 'cut';
    if (hard && isStill(a) && isStill(b)) {
      add(
        `camera[${i}]`,
        `"${a.shot}" cuts to "${b.shot}" with both cameras frozen: the cut feels like a slide change. Keep the camera moving ` +
          'into the cut (push, dolly or handheld), or give this shot a transition.',
      );
    }
    if (b.transition && b.transition.type !== 'cut') {
      const d = b.transition.duration;
      const need = b.transition.type === 'crossfade' ? d : d / 2;
      if (b.to - b.from < need + 0.2 || (b.transition.type !== 'crossfade' && a.to - a.from < d / 2 + 0.2)) {
        add(`camera[${i}].transition.duration`, `the ${b.transition.type} (${d}s) is too long for the shots around the cut: shorten it`);
      }
    }
  }

  // 3. Objects that pop in or out in a single frame. A swap (one copy vanishes as another appears) is fine.
  const fastFades = scene.objects.flatMap((o) =>
    (o.motion ?? []).flatMap((m) => (m.type === 'fade' && Math.abs(m.to - m.from) > 0.6 && m.end - m.start < POP_SECONDS ? [{ id: o.id, at: m.start, inward: m.to > m.from }] : [])),
  );
  const isSwap = (id: string, at: number, inward: boolean) => fastFades.some((f) => f.id !== id && f.inward !== inward && Math.abs(f.at - at) < 0.1);
  const cutTimes = shots.slice(1).map((c) => c.from);
  const nearCut = (t: number) => cutTimes.some((c) => Math.abs(c - t) < 0.1);
  scene.objects.forEach((o, i) => {
    o.motion?.forEach((m, j) => {
      const p = `objects[${i}].motion[${j}]`;
      if (m.type === 'fade' && Math.abs(m.to - m.from) > 0.6 && m.end - m.start < POP_SECONDS && !isSwap(o.id, m.start, m.to > m.from) && !nearCut(m.start)) {
        add(p, `"${o.id}" ${m.to > m.from ? 'pops in' : 'vanishes'} in ${Math.round((m.end - m.start) * 1000)} ms: fade over 0.2-0.4s, or scale it in with backOut.`);
      }
      if (m.type === 'scale' && Math.min(m.from, m.to) < 0.2 && Math.max(m.from, m.to) > 0.8 && m.end - m.start < POP_SECONDS) {
        add(p, `"${o.id}" snaps its size in ${Math.round((m.end - m.start) * 1000)} ms: scale over 0.25-0.5s with backOut or spring.`);
      }
      // 4. Moves that stop dead.
      if (m.type === 'path' && (m.ease === 'linear' || m.ease === 'in') && m.to < duration - 0.05 && !(m.overshoot ?? 0) && !nearCut(m.to)) {
        const continues =
          o.motion!.some((x) => x !== m && x.type === 'path') ||
          // Handed over to another copy, or faded out as it arrives.
          o.motion!.some((x) => x.type === 'fade' && x.to < 0.1 && Math.abs(x.start - m.to) < 0.15);
        if (!continues) {
          add(
            p,
            `"${o.id}" ends its move at ${m.to}s at full speed and stops dead (ease "${m.ease}"). Land it with "out", "spring" ` +
              'or "backOut", or let it keep going until it leaves the frame or the shot cuts.',
          );
        }
      }
    });
  });

  // 5. Text that appears exactly on a cut fights the cut for attention.
  const onCut = (scene.overlays ?? []).flatMap((ov, i) => (cutTimes.some((c) => Math.abs(ov.start - c) < CUT_MARGIN) && ov.start !== 0 ? [i] : []));
  if (onCut.length) {
    add(
      onCut.length === 1 ? `overlays[${onCut[0]}].start` : 'overlays',
      `${onCut.length === 1 ? 'An overlay appears' : `${onCut.length} overlays appear`} exactly on a cut (overlays ${onCut.join(', ')}), ` +
        'so text and picture change at once. Let the new shot land first: start text 0.15-0.3s after the cut, and stagger ' +
        'several items 0.1-0.2s apart.',
    );
  }

  // 6. Screen direction flips: the same model moving left in one shot and right in the next confuses the viewer.
  out.push(...directionFlips(scene));
  return out;
}

/** Horizontal screen direction (+1 right, -1 left, 0 none) of each moving model, per shot, at mid-shot. */
function directionFlips(scene: Scene): MotionWarning[] {
  const out: MotionWarning[] = [];
  const { width, height } = scene.format;
  const cam = new PerspectiveCamera(35, width / height, 0.05, 5000);
  const lastDir = new Map<string, { dir: number; shot: string }>();
  for (const [i, shot] of scene.camera.entries()) {
    const mid = (shot.from + shot.to) / 2;
    const dt = Math.min(0.1, (shot.to - shot.from) / 4);
    if (dt <= 0) continue;
    let a;
    let b;
    try {
      a = evaluateScene(scene, mid - dt);
      b = evaluateScene(scene, mid + dt);
    } catch {
      return out;
    }
    cam.position.fromArray(b.camera.position);
    cam.fov = b.camera.fov;
    cam.updateProjectionMatrix();
    cam.lookAt(new Vector3(...b.camera.target));
    cam.updateMatrixWorld();
    const seen = new Map<string, number>();
    for (const o of scene.objects) {
      if (!o.asset || !o.motion?.some((m) => m.type === 'path' && m.from < mid + dt && m.to > mid - dt)) continue;
      const fa = a.objects[o.id];
      const fb = b.objects[o.id];
      if (!fa || !fb || fb.opacity < 0.1) continue;
      const pa = new Vector3(...fa.position).project(cam);
      const pb = new Vector3(...fb.position).project(cam);
      if (Math.abs(pb.x) > 1.1 || Math.abs(pb.y) > 1.1 || pb.z > 1) continue;
      const dx = pb.x - pa.x;
      if (Math.abs(dx) < 0.01) continue;
      seen.set(o.asset, Math.sign(dx));
    }
    for (const [asset, dir] of seen) {
      const prev = lastDir.get(asset);
      if (prev && prev.dir !== dir) {
        out.push({
          path: `camera[${i}]`,
          message:
            `${asset} moves ${dir > 0 ? 'right' : 'left'} on screen in "${shot.shot}" but ${prev.dir > 0 ? 'right' : 'left'} in ` +
            `"${prev.shot}": the viewer reads that as turning back. Keep the travel direction across cuts (put the camera on the ` +
            'same side of the motion), unless the story turns it around.',
        });
      }
      lastDir.set(asset, { dir, shot: shot.shot });
    }
  }
  return out;
}
