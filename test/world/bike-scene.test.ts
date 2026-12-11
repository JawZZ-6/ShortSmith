import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { evaluateScene } from '../../src/runtime/evaluate.ts';
import { SceneSchema, type Scene } from '../../src/scene/schema.ts';
import { motionWarnings } from '../../src/scene/motion-lint.ts';
import { bikeRootPose, bikeState, GENERIC_RIG } from '../../src/world/bike-motion.ts';
import { bikeMotion } from '../../src/world/bike-path.ts';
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
    // Lower by J's weight on the suspension (the rider sag), at the middle of the wheelbase.
    const st = bikeState(GENERIC_RIG, bikeMotion(s.objects[0]!), 0.5);
    const rake = Math.acos(GENERIC_RIG.steerAxis.dir[1] / Math.hypot(...GENERIC_RIG.steerAxis.dir));
    expect(st.rearCompression).toBeGreaterThan(0.01);
    expect(f.position[1]).toBeCloseTo(-(st.rearCompression + st.forkCompression * Math.cos(rake)) / 2, 3);
    expect(fwd(f.quaternion).x).toBeCloseTo(1, 3);
  });

  it('leans into a right-hand corner: up tilts to the right of travel', () => {
    const s = scene({ path: circle(20), speed: [{ t: 0, kmh: 36 }] });
    const f = evaluateScene(s, 3).objects.moto!;
    const u = up(f.quaternion);
    const right = fwd(f.quaternion).cross(new THREE.Vector3(0, 1, 0)).normalize();
    const want = bikeState(GENERIC_RIG, bikeMotion(s.objects[0]!), 3).lean;
    expect(Math.asin(u.dot(right))).toBeCloseTo(want, 3);
    expect(want).toBeGreaterThan(0.3);
  });

  it('pitching under braking keeps the rear tyre on the ground', () => {
    const s = scene({ path: [[0, 0, 0], [0, 0, -100]], speed: [{ t: 0, kmh: 50 }, { t: 2, kmh: 0 }] });
    const f = evaluateScene(s, 1).objects.moto!;
    const q = new THREE.Quaternion(...(f.quaternion as [number, number, number, number]));
    // The rear axle on its swingarm (turned about the pivot by the rear suspension) stays one wheel radius up.
    const st = bikeState(GENERIC_RIG, bikeMotion(s.objects[0]!), 1);
    const pivot = new THREE.Vector3(...GENERIC_RIG.swingarmPivot);
    const axle = new THREE.Vector3(...GENERIC_RIG.axleRear).sub(pivot).applyAxisAngle(new THREE.Vector3(1, 0, 0), st.swingarm).add(pivot);
    const rear = axle.applyQuaternion(q).add(new THREE.Vector3(...f.position));
    expect(rear.y).toBeCloseTo(GENERIC_RIG.wheelRadiusRear, 2);
    expect(st.rearCompression).toBeLessThan(0); // braking unloads the rear: it extends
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
      const st = bikeState(GENERIC_RIG, bikeMotion(s.objects[0]!), 1.5);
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

  it('braking 100 to 0 km/h in 2 s (1.4 g) is past the stoppie / tyre limit', () => {
    const w = motionWarnings(scene({ path: [[0, 0, 0], [0, 0, -300]], speed: [{ t: 0, kmh: 100 }, { t: 2, kmh: 0 }] }));
    expect(w.map((x) => x.message).join('\n')).toMatch(/moto brakes at 1.4 g at 0s: past what it can do \(1.1 g, then the tyres slide\): give it more time/);
  });

  it('0 to 100 km/h in 1.5 s (1.9 g) is past the wheelie / grip limit', () => {
    const w = motionWarnings(scene({ path: [[0, 0, 0], [0, 0, -300]], speed: [{ t: 0, kmh: 0 }, { t: 1.5, kmh: 100 }] }));
    expect(w.map((x) => x.message).join('\n')).toMatch(/moto accelerates at 1.9 g at 0s: past what it can do \(1.1 g, then the rear tyre spins\): give it more time/);
  });

  it('at high speed the power is the limit: 150 to 200 km/h in 2 s', () => {
    const w = motionWarnings(scene({ path: [[0, 0, 0], [0, 0, -400]], speed: [{ t: 0, kmh: 150 }, { t: 2, kmh: 200 }] }));
    expect(w.map((x) => x.message).join('\n')).toMatch(/moto accelerates at 0.7 g at 0s: past what it can do \(0.\d g at 150 km\/h, then it runs out of power\)/);
  });

  it('braking at 0.8 g while leaned over 40° is past the tyres\' grip (friction circle)', () => {
    // Steady 40° corner: v² = g r tan 40°, r 40 m.
    const v = Math.sqrt(9.81 * 40 * Math.tan((40 * Math.PI) / 180)) * 3.6;
    const w = motionWarnings(scene({ path: circle(40, 64, 0.95), speed: [{ t: 0, kmh: v }, { t: 2, kmh: v }, { t: 2 + v / 3.6 / (0.8 * 9.81) / 3, kmh: (v * 2) / 3 }] }));
    expect(w.map((x) => x.message).join('\n')).toMatch(/moto asks the tyres for 1\.1[1-9] g at [\d.]+s \(braking 0.8 g while cornering 0.8 g\): more than their grip \(1.10 g\)/);
  });

  it('a speed above the bike\'s top speed is flagged', () => {
    const w = motionWarnings(scene({ path: [[0, 0, 0], [0, 0, -2000]], speed: [{ t: 0, kmh: 300 }] }));
    expect(w.map((x) => x.message).join('\n')).toMatch(/moto goes 300 km\/h at 0s: faster than its top speed \(about 2\d\d km\/h\)/);
  });

  it('uses the installed bike\'s own figures when given its rig', () => {
    const slow: BikeRig = { ...GENERIC_RIG, physics: { ...GENERIC_RIG.physics, powerKw: 15 } };
    const s = scene({ path: [[0, 0, 0], [0, 0, -400]], speed: [{ t: 0, kmh: 60 }, { t: 3, kmh: 100 }] });
    expect(motionWarnings(s).filter((x) => /accelerates/.test(x.message))).toEqual([]);
    expect(motionWarnings(s, { moto: slow }).map((x) => x.message).join('\n')).toMatch(/moto accelerates at 0.4 g at 0s: past what it can do \(0.\d g at 60 km\/h, then it runs out of power\)/);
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

describe('J leans his body into corners with the bike', () => {
  // A right-hand circle: circle() turns towards +X from heading +X... use a right turn from heading −Z.
  const right: V3[] = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 47) * 1.8 * Math.PI;
    return [30 - 30 * Math.cos(a), 0, -30 * Math.sin(a)] as V3;
  });
  const clips = {
    rider: Object.fromEntries(['ride-bike-naked-neutral', 'ride-bike-naked-hangoff-right', 'ride-bike-naked-hangoff-left', 'ride-bike-naked-leanout-right', 'ride-bike-naked-leanout-left'].map((c) => [c, { duration: 0.033 }])),
  };
  function ride(riderStyle?: string): Scene {
    return SceneSchema.parse({
      version: 1,
      format: { width: 1080, height: 1920, fps: 30, duration: 6 },
      objects: [
        { id: 'moto', asset: 'lib:bike-naked', transform: { position: [0, 0, 0] }, bike: { path: right, speed: [{ t: 0, kmh: 50 }], ...(riderStyle ? { riderStyle } : {}) } },
        { id: 'rider', asset: 'lib:j', transform: { position: [0, 0, 0] }, attach: [{ to: 'moto', from: 0 }], animation: { clip: 'ride-bike-naked-neutral' } },
      ],
      camera: [{ shot: 's1', from: 0, to: 6, type: 'static', position: [0, 2, 8], lookAt: 'moto' }],
    });
  }
  const weights = (s: Scene, t: number) => Object.fromEntries((evaluateScene(s, t, { clips }).objects.rider!.clips ?? []).map((c) => [c.clip, c.weight]));

  it('hanging off: deep in a right-hander he plays the hang-off-right pose, on the straight the neutral one', () => {
    const w = weights(ride('hangoff'), 3);
    expect(w['ride-bike-naked-hangoff-right']).toBeCloseTo(1, 2);
    expect(w['ride-bike-naked-neutral'] ?? 0).toBeCloseTo(0, 2);
    const w0 = weights(ride('hangoff'), 0);
    expect(w0['ride-bike-naked-neutral']).toBeCloseTo(1, 3);
  });

  it('leaning out uses the lean-out pose; riding in line adds nothing', () => {
    expect(weights(ride('leanout'), 3)['ride-bike-naked-leanout-right']).toBeCloseTo(1, 2);
    expect(Object.keys(weights(ride(), 3))).toEqual(['ride-bike-naked-neutral']);
  });

  it('leaves the clips alone when the J model has no style poses (an older install)', () => {
    const s = ride('hangoff');
    const old = { rider: { 'ride-bike-naked-neutral': { duration: 0.033 } } };
    expect((evaluateScene(s, 3, { clips: old }).objects.rider!.clips ?? []).map((c) => c.clip)).toEqual(['ride-bike-naked-neutral']);
  });
});

describe('leaned tyres roll on their crowns', () => {
  it('in a steady corner the tyre crown centre sits its crown radius above the ground, right over the path', () => {
    const r = 30;
    const path: V3[] = Array.from({ length: 60 }, (_, i) => {
      const a = (i / 59) * 1.5 * Math.PI;
      return [r - r * Math.cos(a), 0, -r * Math.sin(a)] as V3;
    });
    const b = { path, speed: [{ t: 0, kmh: 50 }] };
    const t = 4;
    const pose = bikeRootPose(GENERIC_RIG, b, t);
    const st = pose.state;
    expect((st.lean * 180) / Math.PI).toBeGreaterThan(25);
    const crownT = (GENERIC_RIG.physics!.tyreCrownFrontM! + GENERIC_RIG.physics!.tyreCrownRearM!) / 2;
    const q = new THREE.Quaternion(...pose.quaternion);
    // The crown centre under the middle of the wheelbase, in the bike's frame (suspension pitch is tiny here).
    const c = new THREE.Vector3(0, crownT, 0).applyQuaternion(q).add(new THREE.Vector3(...pose.position));
    // Less the suspension squatting under the cornering load (along the leaned bike's up).
    const rake = Math.acos(GENERIC_RIG.steerAxis.dir[1] / Math.hypot(...GENERIC_RIG.steerAxis.dir));
    const drop = (st.rearCompression + st.forkCompression * Math.cos(rake)) / 2;
    expect(c.y).toBeCloseTo(crownT - drop * Math.cos(st.lean), 2);
    // Right over the path, but for the squat and rider sag (along the leaned bike's up).
    expect(Math.hypot(c.x - st.position[0], c.z - st.position[2])).toBeCloseTo(drop * Math.sin(st.lean), 2);
    // And the bike's middle sits to the outside of the path (left of a right-hander) by about t·sin(lean) (plus the squat's share).
    const side = Math.hypot(pose.position[0] - st.position[0], pose.position[2] - st.position[2]);
    expect(side).toBeCloseTo((crownT + drop) * Math.sin(st.lean), 2);
  });
});
