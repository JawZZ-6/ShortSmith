// The real run needs Blender: set SHORTSMITH_TEST_BLENDER to a blender executable (or a stand-in that runs the script
// with the bpy module); without it these tests are skipped. The body is the real Rocketbox Male_Adult_07 (MIT).
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runRecipe } from '../../src/world/recipe.ts';
import { STYLE_OFFSET } from '../../src/world/bike-physics.ts';
import { CONTACT_LIMITS, RIDER_OFFSETS, riderClipNames, type RiderInput } from '../../src/world/rider.ts';
import { BikeMapSchema } from '../../src/world/manifest.ts';
import type { BikeRig } from '../../src/world/rig.ts';
import { FIXTURES } from '../helpers/workspace.ts';

const W = path.join(FIXTURES, 'world');
// The toy bike, prepared by the bike recipe first, so J is fitted to (and checked against) a real prepared model.
const TOY_MAP = BikeMapSchema.parse({
  wheelbaseM: 1.43,
  forward: '+X',
  up: '+Y',
  parts: { wheelFront: ['^front (rim|tire)'], wheelRear: ['^rear (rim|tire)'], steer: ['^handlebars', '^grips', '^lower clamps'], forkSlider: ['^fork_tube'], swingarm: ['^swingarm'] },
  logos: ['^logo'],
  points: { seat: ['^seat'], gripLeft: ['^grips'], gripRight: ['^grips'], pegLeft: ['^peg'], pegRight: ['^peg'] },
});
let RIG: BikeRig;
const INPUT: RiderInput = {
  textures: {},
  anims: { idle: path.join(W, 'toy-anim-idle.fbx'), walk: path.join(W, 'rocketbox-walk.fbx'), crouch: path.join(W, 'rocketbox-crouch.fbx') },
  helmet: path.join(W, 'toy-helmet.glb'),
  boots: path.join(W, 'toy-boot.glb'),
  bikes: {},
  heightM: 1.78,
  paint: { helmet: '#1f3a5f', glass: '#0b0d10' },
  offsets: RIDER_OFFSETS,
};

type V3 = [number, number, number];
const add = (a: V3, b: V3) => new THREE.Vector3(a[0] + b[0], a[1] + b[1], a[2] + b[2]);

describe.skipIf(!process.env.SHORTSMITH_TEST_BLENDER)('rider recipe (needs Blender)', () => {
  const exe = process.env.SHORTSMITH_TEST_BLENDER!;
  let out: string;
  let result: Awaited<ReturnType<typeof runRecipe>>;
  let gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] };
  let headRest: THREE.Quaternion;
  beforeAll(async () => {
    out = await mkdtemp(path.join(tmpdir(), 'rider é '));
    const bikeOut = path.join(out, 'toy-bike');
    await mkdir(bikeOut);
    const bike = await runRecipe('bike', path.join(W, 'toy-bike.glb'), TOY_MAP, bikeOut, { exe });
    RIG = bike.rig!;
    INPUT.bikes = { toy: RIG };
    INPUT.models = { toy: bike.glb };
    result = await runRecipe('rider', path.join(W, 'rocketbox-male-07.fbx'), INPUT, out, { exe });
    const buf = await readFile(result.glb);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res as never, rej));
    gltf.scene.updateMatrixWorld(true);
    headRest = gltf.scene.getObjectByName('Bip01_Head')!.getWorldQuaternion(new THREE.Quaternion());
  }, 300_000);
  afterAll(async () => {
    if (out) await rm(out, { recursive: true, force: true });
  });

  /** World position of a bone at time t of a clip. */
  function pose(clip: string, t = 0): (bone: string) => THREE.Vector3 {
    const mixer = new THREE.AnimationMixer(gltf.scene);
    const c = gltf.animations.find((a) => a.name === clip);
    if (!c) throw new Error(`no clip ${clip}: ${gltf.animations.map((a) => a.name).join(', ')}`);
    mixer.clipAction(c).play();
    mixer.setTime(t);
    gltf.scene.updateMatrixWorld(true);
    const snap = new Map<string, THREE.Vector3>();
    gltf.scene.traverse((o) => snap.set(o.name, o.getWorldPosition(new THREE.Vector3())));
    mixer.stopAllAction();
    mixer.uncacheRoot(gltf.scene);
    return (bone) => {
      const v = snap.get(bone.replace(/ /g, '_'));
      if (!v) throw new Error(`no node ${bone}`);
      return v;
    };
  }

  /** World points (skinned in the current pose) of every mesh under `root`, optionally only those of matching materials. */
  function worldPoints(root: THREE.Object3D, mat?: RegExp): THREE.Vector3[] {
    const pts: THREE.Vector3[] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if ((m as THREE.SkinnedMesh).isSkinnedMesh) (m as THREE.SkinnedMesh).skeleton.update();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const g = m.geometry;
      const groups = g.groups.length ? g.groups : [{ start: 0, count: g.index ? g.index.count : g.attributes.position!.count, materialIndex: 0 }];
      const seen = new Set<number>();
      for (const grp of groups) {
        if (mat && !mat.test(mats[grp.materialIndex ?? 0]!.name)) continue;
        for (let i = grp.start; i < grp.start + grp.count; i++) {
          const vi = g.index ? g.index.getX(i) : i;
          if (seen.has(vi)) continue;
          seen.add(vi);
          pts.push(m.getVertexPosition(vi, new THREE.Vector3()).applyMatrix4(m.matrixWorld));
        }
      }
    });
    return pts;
  }

  /** Runs fn with the scene posed at time t of a clip. */
  function posed<T>(clip: string, t: number, fn: () => T): T {
    const mixer = new THREE.AnimationMixer(gltf.scene);
    mixer.clipAction(gltf.animations.find((a) => a.name === clip)!).play();
    mixer.setTime(t);
    gltf.scene.updateMatrixWorld(true);
    try {
      return fn();
    } finally {
      mixer.stopAllAction();
      mixer.uncacheRoot(gltf.scene);
    }
  }

  for (const clip of ['idle', 'walk', 'ride-toy-neutral']) {
    it(`helmet sits upright on the head in ${clip}: eyes inside, visor in front at eye level, a real helmet's size`, () => {
      posed(clip, 0, () => {
        const helmet = gltf.scene.getObjectByName('helmet')!;
        const box = new THREE.Box3().setFromPoints(worldPoints(helmet));
        const glass = worldPoints(helmet, /helmet_visor/);
        const g = glass.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(glass.length);
        const eyes = gltf.scene.getObjectByName('Bip01_LEye')!.getWorldPosition(new THREE.Vector3()).add(gltf.scene.getObjectByName('Bip01_REye')!.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
        const head = gltf.scene.getObjectByName('Bip01_Head')!;
        // J faces -Z: the visor is in front of his eyes and at their height, whatever the clip does with his head.
        const fwd = new THREE.Vector3(0, 0, -1);
        const turn = head.getWorldQuaternion(new THREE.Quaternion()).multiply(headRest.clone().invert());
        if (clip !== 'ride-toy-neutral') expect((2 * Math.acos(Math.min(1, Math.abs(turn.w))) * 180) / Math.PI).toBeLessThan(45);
        expect(box.containsPoint(eyes)).toBe(true);
        expect(g.clone().sub(eyes).dot(fwd)).toBeGreaterThan(0.03);
        const up = new THREE.Vector3(0, 1, 0);
        expect(Math.abs(g.clone().sub(eyes).dot(up))).toBeLessThan(0.06);
        const size = box.getSize(new THREE.Vector3());
        expect(Math.max(size.x, size.y, size.z)).toBeLessThan(0.34);
        // Nothing of his head pokes out of it (above its bottom edge), give or take a centimetre.
        const head3 = worldPoints(gltf.scene, /head/i).filter((v) => v.y > box.min.y + 0.05);
        const out = head3.filter((v) => !box.clone().expandByScalar(0.01).containsPoint(v));
        expect(out.length).toBe(0);
      });
    });
  }

  it('height is 1.78 m and the clips are named for the bike', () => {
    expect(result.rider!.heightM).toBeCloseTo(1.78, 2);
    expect(Object.keys(result.rider!.clips).sort()).toEqual(riderClipNames(['toy']).sort());
    expect(gltf.animations.map((a) => a.name).sort()).toEqual(riderClipNames(['toy']).sort());
  });

  it('helmet rides the head bone and hides no head face inside it', () => {
    const head = gltf.scene.getObjectByName('Bip01_Head')!;
    const helmet = gltf.scene.getObjectByName('helmet')!;
    let p: THREE.Object3D | null = helmet;
    while (p && p !== head) p = p.parent;
    expect(p).toBe(head);
    const box = new THREE.Box3().setFromObject(helmet);
    let inside = 0;
    gltf.scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const g = m.geometry;
      for (const grp of g.groups.length ? g.groups : [{ start: 0, count: g.index!.count, materialIndex: 0 }]) {
        if (!/head/i.test(mats[grp.materialIndex ?? 0]!.name)) continue;
        for (let i = grp.start; i < grp.start + grp.count; i += 3) {
          const vs = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(g.attributes.position as THREE.BufferAttribute, g.index!.getX(i + k)).applyMatrix4(m.matrixWorld));
          if (vs.every((v) => box.containsPoint(v))) inside++;
        }
      }
    });
    expect(inside).toBe(0);
  });

  it('helmet paint is one solid colour', () => {
    const mats: THREE.MeshStandardMaterial[] = [];
    gltf.scene.getObjectByName('helmet')!.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m) mats.push(m);
    });
    const paint = mats.find((m) => m.name.startsWith('helmet_paint'))!;
    expect(paint.map).toBeNull();
    const want = new THREE.Color('#1f3a5f');
    expect(Math.abs(paint.color.r - want.r) + Math.abs(paint.color.g - want.g) + Math.abs(paint.color.b - want.b)).toBeLessThan(0.03);
  });

  it('no skin shows under the helmet: his head and neck wear a dark balaclava', () => {
    const heads: THREE.MeshStandardMaterial[] = [];
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) if (/head/i.test(mat.name)) heads.push(mat);
    });
    expect(heads.length).toBeGreaterThan(0);
    for (const h of heads) {
      expect(h.map).toBeNull();
      expect(Math.max(h.color.r, h.color.g, h.color.b)).toBeLessThan(0.06);
    }
  });

  it('two boots on the feet, standing on the ground', () => {
    for (const [boot, foot] of [['boot_L', 'Bip01_L_Foot'], ['boot_R', 'Bip01_R_Foot']] as const) {
      let p: THREE.Object3D | null = gltf.scene.getObjectByName(boot)!;
      while (p && p.name !== foot) p = p.parent;
      expect(p?.name).toBe(foot);
    }
    pose('idle');
    const mixer = new THREE.AnimationMixer(gltf.scene);
    mixer.clipAction(gltf.animations.find((a) => a.name === 'idle')!).play();
    mixer.setTime(0);
    gltf.scene.updateMatrixWorld(true);
    const low = Math.min(...['boot_L', 'boot_R'].map((b) => new THREE.Box3().setFromObject(gltf.scene.getObjectByName(b)!).min.y));
    mixer.stopAllAction();
    expect(Math.abs(low)).toBeLessThan(0.02);
  });

  it("clips carry the bones' motion, not only the pelvis (the toy idle swings the left arm)", () => {
    const a = pose('idle', 0)('Bip01 L Hand');
    const b = pose('idle', 0.99)('Bip01 L Hand');
    expect(a.distanceTo(b)).toBeGreaterThan(0.05);
  });

  it('walk is in place and has a stride', () => {
    // The real Rocketbox walk (m_walk_neutral_01): one cycle that travels forward in the file.
    const end = result.rider!.clips.walk!.durationSec - 0.001;
    const a = pose('walk', 0)('Bip01 Pelvis');
    const b = pose('walk', end)('Bip01 Pelvis');
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.05);
    expect(result.rider!.clips.walk!.strideM).toBeGreaterThan(0.8);
    expect(result.rider!.clips.walk!.strideM).toBeLessThan(2);
  });

  const STYLED = ['ride-toy-hangoff-right', 'ride-toy-hangoff-left', 'ride-toy-leanout-right', 'ride-toy-leanout-left'];
  const RIDES = ['ride-toy-neutral', 'ride-toy-tuck', 'ride-toy-footdown', ...STYLED];
  const glb = (v: readonly number[]) => new THREE.Vector3(v[0], v[1], v[2]);

  it('palms are on the grips in every riding pose: the middle knuckle just over the middle of each grip', () => {
    for (const clip of RIDES) {
      const c = result.rider!.contact![clip]!;
      expect(c.palmL, clip).toBeLessThanOrEqual(CONTACT_LIMITS.palm);
      expect(c.palmR, clip).toBeLessThanOrEqual(CONTACT_LIMITS.palm);
      const at = pose(clip);
      for (const [s, g, a] of [['L', RIG.points.gripLeft, RIG.gripAxisLeft!], ['R', RIG.points.gripRight, RIG.gripAxisRight!]] as const) {
        const k = at(`Bip01 ${s} Finger2`).sub(glb(g));
        const along = k.dot(glb(a));
        const off = k.clone().sub(glb(a).multiplyScalar(along)).length();
        expect(Math.abs(along - RIDER_OFFSETS.palmOutM), `${clip} ${s} along the grip`).toBeLessThan(0.03);
        expect(off, `${clip} ${s} from the grip axis`).toBeGreaterThan(0.01);
        expect(off, `${clip} ${s} from the grip axis`).toBeLessThan(0.045);
      }
    }
  });

  it('hands hold the grips palm down, knuckles forward across the grip (not out along it)', () => {
    const at = pose('ride-toy-neutral');
    for (const [s, a] of [['L', RIG.gripAxisLeft!], ['R', RIG.gripAxisRight!]] as const) {
      const across = at(`Bip01 ${s} Finger1`).sub(at(`Bip01 ${s} Finger4`)); // index knuckle - pinky knuckle
      const along = at(`Bip01 ${s} Finger2`).sub(at(`Bip01 ${s} Hand`)); // wrist -> middle knuckle
      const n = along.clone().cross(across).multiplyScalar(s === 'L' ? 1 : -1).normalize(); // palm normal
      expect(n.y).toBeLessThan(-0.5);
      expect(Math.abs(along.clone().normalize().dot(glb(a)))).toBeLessThan(0.35);
      expect(along.z).toBeLessThan(0); // forward is -Z
    }
  });

  it('boot balls rest on the pegs in neutral and tuck (and the right one at a stop)', () => {
    for (const clip of RIDES) {
      const c = result.rider!.contact![clip]!;
      expect(c.soleR, clip).toBeLessThanOrEqual(CONTACT_LIMITS.sole);
      if (clip !== 'ride-toy-footdown') expect(c.soleL!, clip).toBeLessThanOrEqual(CONTACT_LIMITS.sole);
      // The ankle is behind and above the peg (the ball, not the heel or the arch, is on it).
      const at = pose(clip);
      const ank = at('Bip01 R Foot');
      expect(ank.z - RIG.points.pegRight[2], clip).toBeGreaterThan(0.04);
      expect(ank.z - RIG.points.pegRight[2], clip).toBeLessThan(0.14);
      expect(ank.y - RIG.points.pegRight[1], clip).toBeGreaterThan(0.04);
    }
  });

  it('J sits on the seat (neither floating above it nor sunk into it)', () => {
    for (const clip of ['ride-toy-neutral', 'ride-toy-tuck']) {
      expect(result.rider!.contact![clip]!.seat!, clip).toBeLessThanOrEqual(CONTACT_LIMITS.seat);
      const pel = pose(clip)('Bip01 Pelvis');
      expect(pel.y - RIG.points.seat[1], clip).toBeGreaterThan(0.03);
      expect(pel.y - RIG.points.seat[1], clip).toBeLessThan(0.2);
    }
  });

  it('no part of J goes more than 1.5 cm into the bike (the toy tank is wide)', () => {
    for (const clip of RIDES) {
      const p = result.rider!.contact![clip]!.penetration;
      expect(p, clip).not.toBeNull();
      expect(p!, clip).toBeLessThanOrEqual(CONTACT_LIMITS.penetration);
    }
  });

  it('hanging off a right-hander: hips slide right off the seat, head goes further right, the right knee points out', () => {
    const n = pose('ride-toy-neutral');
    const h = pose('ride-toy-hangoff-right');
    expect(h('Bip01 Pelvis').x - n('Bip01 Pelvis').x).toBeGreaterThan(0.06);
    expect(h('Bip01 Head').x - n('Bip01 Head').x).toBeGreaterThan(0.15);
    expect(h('Bip01 R Calf').x - n('Bip01 R Calf').x).toBeGreaterThan(0.05);
    // Mirror image for a left-hander.
    const l = pose('ride-toy-hangoff-left');
    expect(l('Bip01 Pelvis').x - n('Bip01 Pelvis').x).toBeLessThan(-0.06);
    expect(l('Bip01 Head').x - n('Bip01 Head').x).toBeLessThan(-0.15);
    // The riding physics uses this offset to lean the bike less: the pose and the figure must agree.
    expect(Math.abs(result.rider!.contact!['ride-toy-hangoff-right']!.bodyOffsetM! - STYLE_OFFSET.hangoff)).toBeLessThan(0.03);
    expect(Math.abs(result.rider!.contact!['ride-toy-hangoff-left']!.bodyOffsetM! + STYLE_OFFSET.hangoff)).toBeLessThan(0.03);
  });

  it('leaning out of a right-hander: his upper body stays to the left of the bike\'s middle', () => {
    const n = pose('ride-toy-neutral');
    const o = pose('ride-toy-leanout-right');
    expect(o('Bip01 Head').x - n('Bip01 Head').x).toBeLessThan(-0.08);
    expect(Math.abs(result.rider!.contact!['ride-toy-leanout-right']!.bodyOffsetM! - STYLE_OFFSET.leanout)).toBeLessThan(0.03);
  });

  it('tuck leans further forward than neutral', () => {
    const n = pose('ride-toy-neutral')('Bip01 Head');
    const t = pose('ride-toy-tuck')('Bip01 Head');
    expect(t.y).toBeLessThan(n.y - 0.05);
    expect(t.z).toBeLessThan(n.z); // forward is -Z
    // He gets down as far as the bike lets him (25° more than riding, less where he would go into its screen or tank).
    expect([25, 20, 15, 10, 5]).toContain(result.rider!.contact!['ride-toy-tuck']!.tuckDeg);
  });

  it('footdown puts the left foot down and keeps the right on its peg', () => {
    const at = pose('ride-toy-footdown');
    expect(at('Bip01 L Foot').y).toBeLessThan(0.25);
    expect(result.rider!.contact!['ride-toy-footdown']!.groundL!).toBeLessThanOrEqual(CONTACT_LIMITS.ground); // on its toes
    expect(result.rider!.contact!['ride-toy-footdown']!.soleR).toBeLessThanOrEqual(CONTACT_LIMITS.sole);
  });

  /** Every bone's world position at time t of a clip. */
  function bones(clip: string, t: number): Map<string, THREE.Vector3> {
    const at = pose(clip, t);
    const out = new Map<string, THREE.Vector3>();
    gltf.scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) out.set(o.name, at(o.name));
    });
    return out;
  }

  it('mount starts standing on the ground on the bike\'s left, beside the left peg', () => {
    const at = pose('mount-toy', 0);
    expect(at('Bip01 L Foot').y).toBeLessThan(0.25);
    expect(at('Bip01 R Foot').y).toBeLessThan(0.25);
    expect(at('Bip01 Pelvis').x).toBeLessThan(RIG.points.pegLeft[0]);
    expect(at('Bip01 Pelvis').y).toBeGreaterThan(0.8); // standing, not crouched
    expect(result.rider!.moves!['mount-toy']!.groundM).toBeLessThanOrEqual(CONTACT_LIMITS.ground);
  });

  it("mount swings the right leg over the seat with the ankle at least 10 cm above it, and nothing of J goes into the bike", () => {
    const m = result.rider!.moves!['mount-toy']!;
    // (The toy's seat is short: his leg swings over behind it, so there may be no seat under the ankle at all.)
    if (m.seatClearM !== null) expect(m.seatClearM).toBeGreaterThanOrEqual(0.1);
    expect(m.penetration).toBeLessThanOrEqual(CONTACT_LIMITS.penetration);
    // Half way through, the right ankle is up behind him over the bike's middle, higher than the seat.
    const mid = pose('mount-toy', 1.25)('Bip01 R Foot');
    expect(mid.y).toBeGreaterThan(RIG.points.seat[1]);
    expect(Math.abs(mid.x)).toBeLessThan(0.08);
    expect(mid.z).toBeGreaterThan(RIG.points.seat[2] + 0.3);
  });

  it('mount ends in the footdown pose, dismount starts there and ends standing where mount starts', () => {
    expect(result.rider!.clips['mount-toy']!.durationSec).toBeCloseTo(2.4, 3);
    expect(result.rider!.clips['dismount-toy']!.durationSec).toBeCloseTo(2.4, 3);
    const pairs: [string, number, string, number][] = [
      ['mount-toy', 2.4, 'ride-toy-footdown', 0],
      ['dismount-toy', 0, 'ride-toy-footdown', 0],
      ['dismount-toy', 2.4, 'mount-toy', 0],
    ];
    for (const [a, ta, b, tb] of pairs) {
      const A = bones(a, ta);
      const B = bones(b, tb);
      for (const [name, p] of A) expect(p.distanceTo(B.get(name)!), `${a}@${ta} vs ${b}@${tb}: ${name}`).toBeLessThan(0.01);
    }
  });

  it('crouch faces forward with both feet on the ground, under him (the clip file names its foot bones the other way round)', () => {
    posed('crouch', 0.5, () => {
      const at = pose('crouch', 0.5);
      for (const s of ['L', 'R']) expect(at(`Bip01 ${s} Toe0`).z, s).toBeLessThan(at(`Bip01 ${s} Foot`).z); // toes ahead (−Z)
      expect(at('Bip01 Pelvis').y).toBeLessThan(0.75); // down on his heels
      expect(at('Bip01 Head').z).toBeLessThan(at('Bip01 Pelvis').z + 0.3); // facing forward, not leaning back
      const mid = at('Bip01 L Foot').clone().add(at('Bip01 R Foot')).multiplyScalar(0.5);
      expect(Math.hypot(mid.x, mid.z)).toBeLessThan(0.15);
      const low = Math.min(...['boot_L', 'boot_R'].map((b) => new THREE.Box3().setFromObject(gltf.scene.getObjectByName(b)!).min.y));
      expect(Math.abs(low)).toBeLessThan(0.02);
    });
  });
});
