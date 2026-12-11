import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { evaluateScene } from '../../src/runtime/evaluate.ts';
import { SceneSchema, type Scene } from '../../src/scene/schema.ts';
import { motionWarnings } from '../../src/scene/motion-lint.ts';
import { bikeState, GENERIC_RIG } from '../../src/world/bike-motion.ts';
import type { BikeRig } from '../../src/world/rig.ts';
import { applyBikes, registerBike, resetBikes } from '../../render-page/bike.ts';

type V3 = [number, number, number];
function circle(r: number, n = 48, turns = 0.9): V3[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / (n - 1)) * turns * 2 * Math.PI;
    return [r * Math.sin(a), 0, -r * Math.cos(a) + r] as V3;
  });
}

function scene(bike: Record<string, unknown>, duration = 6): Scene {
  return SceneSchema.parse({
    version: 1,
    format: { width: 1080, height: 1920, fps: 30, duration },
    objects: [{ id: 'moto', asset: 'lib:bike-naked', transform: { position: [9, 9, 9] }, bike }],
    camera: [{ shot: 's1', from: 0, to: duration, type: 'static', position: [0, 2, 8], lookAt: 'moto' }],
  });
}

const up = (q: number[]) => new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(...(q as [number, number, number, number])));
const fwd = (q: number[]) => new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(...(q as [number, number, number, number])));

describe('bikes in a scene', () => {
  it('the bike follows its path (ignoring transform.position) and faces along it', () => {
    const s = scene({ path: [[0, 0, 0], [10, 0, 0]], speed: [{ t: 0, kmh: 36 }] });
    const f = evaluateScene(s, 0.5).objects.moto!;
    expect(f.position[0]).toBeCloseTo(5, 2);
    expect(f.position[1]).toBeCloseTo(0, 3);
    expect(fwd(f.quaternion).x).toBeCloseTo(1, 3);
  });

  it('leans into a right-hand corner: up tilts to the right of travel', () => {
    const s = scene({ path: circle(20), speed: [{ t: 0, kmh: 36 }] });
    const f = evaluateScene(s, 3).objects.moto!;
    const u = up(f.quaternion);
    const right = fwd(f.quaternion).cross(new THREE.Vector3(0, 1, 0)).normalize();
    const want = bikeState(GENERIC_RIG, s.objects[0]!.bike!, 3).lean;
    expect(Math.asin(u.dot(right))).toBeCloseTo(want, 3);
    expect(want).toBeGreaterThan(0.3);
  });

  it('pitching under braking keeps the rear tyre on the ground', () => {
    const s = scene({ path: [[0, 0, 0], [0, 0, -100]], speed: [{ t: 0, kmh: 50 }, { t: 2, kmh: 0 }] });
    const f = evaluateScene(s, 1).objects.moto!;
    const q = new THREE.Quaternion(...(f.quaternion as [number, number, number, number]));
    const rear = new THREE.Vector3(0, 0, GENERIC_RIG.wheelbaseM / 2).applyQuaternion(q).add(new THREE.Vector3(...f.position));
    expect(rear.y).toBeCloseTo(0, 4);
    const front = new THREE.Vector3(0, 0, -GENERIC_RIG.wheelbaseM / 2).applyQuaternion(q).add(new THREE.Vector3(...f.position));
    expect(front.y).toBeLessThan(0); // the chassis noses down; the fork slider takes it up again
  });

  it('the front tyre stays on the ground when braking and when accelerating hard', () => {
    const dirU = new THREE.Vector3(...GENERIC_RIG.steerAxis.dir).normalize();
    for (const speed of [
      [{ t: 0, kmh: 50 }, { t: 2, kmh: 0 }],
      [{ t: 0, kmh: 0 }, { t: 3, kmh: 80 }],
    ]) {
      const s = scene({ path: [[0, 0, 0], [0, 0, -200]], speed });
      const f = evaluateScene(s, 1.5).objects.moto!;
      const st = bikeState(GENERIC_RIG, s.objects[0]!.bike!, 1.5);
      expect(Math.abs(st.forkCompression)).toBeGreaterThan(0.005);
      const q = new THREE.Quaternion(...(f.quaternion as [number, number, number, number]));
      const axle = new THREE.Vector3(...GENERIC_RIG.axleFront).addScaledVector(dirU, st.forkCompression).applyQuaternion(q).add(new THREE.Vector3(...f.position));
      expect(Math.abs(axle.y - GENERIC_RIG.wheelRadiusFront)).toBeLessThan(0.002);
    }
  });

  it('warns when the bike reaches the end of its path still moving, and when the steering hits its lock', () => {
    const end = motionWarnings(scene({ path: [[0, 0, 0], [0, 0, -20]], speed: [{ t: 0, kmh: 36 }] }));
    expect(end.map((x) => x.message).join('\n')).toMatch(/moto reaches the end of its path at 2s still doing 36 km\/h: lengthen the path or slow to 0 km\/h/);
    const lock = motionWarnings(scene({ path: [[0, 0, 0], [0, 0, -3], [3, 0, -3], [3, 0, -60]], speed: [{ t: 0, kmh: 15 }] }));
    expect(lock.map((x) => x.message).join('\n')).toMatch(/steering on moto at [\d.]+s needs more than 35° of lock: widen the corner/);
  });

  it('warns when the corner needs more lean than the bike has', () => {
    const w = motionWarnings(scene({ path: circle(20), speed: [{ t: 0, kmh: 150 }] }));
    expect(w.map((x) => x.message).join('\n')).toMatch(/lean clamped at 50° on moto at [\d.]+s: slow down or widen the corner/);
  });

  it('warns about braking harder than 1.1 g and accelerating harder than 0.8 g', () => {
    const hard = motionWarnings(scene({ path: [[0, 0, 0], [0, 0, -300]], speed: [{ t: 0, kmh: 100 }, { t: 1, kmh: 0 }] }));
    expect(hard.map((x) => x.message).join('\n')).toMatch(/speed change on moto at 0s is faster than a motorbike can brake \(> 1.1 g\)/);
    const launch = motionWarnings(scene({ path: [[0, 0, 0], [0, 0, -300]], speed: [{ t: 0, kmh: 0 }, { t: 1, kmh: 60 }] }));
    expect(launch.map((x) => x.message).join('\n')).toMatch(/faster than a motorbike can accelerate \(> 0.8 g\)/);
  });

  it('a normal ride gives no bike warnings', () => {
    const w = motionWarnings(scene({ path: circle(30), speed: [{ t: 0, kmh: 0 }, { t: 3, kmh: 40 }, { t: 6, kmh: 30 }] }));
    expect(w.filter((x) => /moto/.test(x.message))).toEqual([]);
  });
});

describe('bike parts in the render page', () => {
  const rig: BikeRig = { ...GENERIC_RIG, steerAxis: { origin: [0, 0.9, -0.45], dir: [0, Math.cos(0.43), Math.sin(0.43)] }, groups: ['steer', 'forkSlider', 'wheelFront', 'swingarm', 'wheelRear'] };
  function bikeRoot(): THREE.Object3D {
    const root = new THREE.Group();
    const steer = Object.assign(new THREE.Group(), { name: 'grp_steer' });
    steer.position.set(...(rig.steerAxis.origin as V3));
    const slider = Object.assign(new THREE.Group(), { name: 'grp_forkSlider' });
    const wf = Object.assign(new THREE.Group(), { name: 'grp_wheelFront' });
    wf.position.set(0, -0.6, -0.27);
    const swing = Object.assign(new THREE.Group(), { name: 'grp_swingarm' });
    swing.position.set(0, 0.38, 0.16);
    const wr = Object.assign(new THREE.Group(), { name: 'grp_wheelRear' });
    wr.position.set(0, -0.08, 0.55);
    root.add(steer, swing);
    steer.add(slider);
    slider.add(wf);
    swing.add(wr);
    return root;
  }

  it('spins the wheels by distance / radius and steers about the steering axis', () => {
    resetBikes();
    const root = bikeRoot();
    const motion = { path: circle(20), speed: [{ t: 0, kmh: 36 }] };
    registerBike('moto', root, rig, motion);
    applyBikes(1);
    const st = bikeState(rig, motion, 1);
    const wr = root.getObjectByName('grp_wheelRear')!;
    const ang = 2 * Math.acos(Math.min(1, Math.abs(wr.quaternion.w)));
    expect(ang).toBeCloseTo(st.wheelRear % (2 * Math.PI), 4);
    const steer = root.getObjectByName('grp_steer')!;
    const axisAngle = new THREE.Vector3(steer.quaternion.x, steer.quaternion.y, steer.quaternion.z).normalize();
    expect(Math.abs(axisAngle.dot(new THREE.Vector3(...(rig.steerAxis.dir as V3))))).toBeCloseTo(1, 4);
    expect(steer.position.toArray()).toEqual(rig.steerAxis.origin);
  });

  it('pushes the fork slider up the steering axis by the fork compression', () => {
    resetBikes();
    const root = bikeRoot();
    const motion = { path: [[0, 0, 0], [0, 0, -100]] as V3[], speed: [{ t: 0, kmh: 50 }, { t: 2, kmh: 0 }] };
    registerBike('moto', root, rig, motion);
    applyBikes(1);
    const c = bikeState(rig, motion, 1).forkCompression;
    expect(c).toBeGreaterThan(0);
    const slider = root.getObjectByName('grp_forkSlider')!;
    expect(slider.position.length()).toBeCloseTo(c, 6);
    expect(slider.position.clone().normalize().dot(new THREE.Vector3(...(rig.steerAxis.dir as V3)))).toBeCloseTo(1, 6);
  });
});
