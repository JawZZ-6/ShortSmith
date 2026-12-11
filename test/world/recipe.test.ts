// The real run needs Blender: set SHORTSMITH_TEST_BLENDER to a blender executable (or a stand-in that runs the script
// with the bpy module); without it these tests are skipped.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BikeMapSchema } from '../../src/world/manifest.ts';
import { runRecipe } from '../../src/world/recipe.ts';
import { BikeRigSchema } from '../../src/world/rig.ts';
import { kickstandAngle } from '../../src/world/bike-motion.ts';
import { PARK_LEAN_DEG } from '../../src/world/bike-physics.ts';
import { loadGlbScene, triangles, worldPos } from '../helpers/three-glb.ts';
import { pngPixels } from '../helpers/png.ts';
import { FIXTURES } from '../helpers/workspace.ts';

const TOY = path.join(FIXTURES, 'world', 'toy-bike.glb');
const MAP = BikeMapSchema.parse({
  wheelbaseM: 1.43,
  forward: '+X',
  up: '+Y',
  parts: {
    wheelFront: ['^front (rim|tire)'],
    wheelRear: ['^rear (rim|tire)'],
    steer: ['^handlebars', '^lower clamps'],
    forkSlider: ['^fork_tube'],
    swingarm: ['^swingarm'],
    kickstand: ['^kickstand'],
  },
  logos: ['^logo'],
  points: { seat: ['^seat'], gripLeft: ['^grips'], gripRight: ['^grips'], pegLeft: ['^peg'], pegRight: ['^peg'] },
});

describe.skipIf(!process.env.SHORTSMITH_TEST_BLENDER)('bike recipe (needs Blender)', () => {
  const exe = process.env.SHORTSMITH_TEST_BLENDER!;
  let out: string;
  let result: Awaited<ReturnType<typeof runRecipe>>;
  let scene: THREE.Object3D;
  beforeAll(async () => {
    out = await mkdtemp(path.join(tmpdir(), 'recipe é '));
    result = await runRecipe('bike', TOY, MAP, out, { exe });
    scene = await loadGlbScene(result.glb);
  }, 120_000);
  afterAll(async () => {
    await rm(out, { recursive: true, force: true });
  });

  it('scales to the real wheelbase and faces -Z', () => {
    const f = worldPos(scene, 'grp_wheelFront');
    const r = worldPos(scene, 'grp_wheelRear');
    expect(f.distanceTo(r)).toBeCloseTo(1.43, 2);
    expect(f.z).toBeLessThan(r.z);
    expect(Math.abs(f.x)).toBeLessThan(0.002);
    expect(f.y).toBeCloseTo(0.3, 2);
  });

  it('stands on the ground with the contact midpoint at the origin', () => {
    const box = new THREE.Box3().setFromObject(scene);
    expect(box.min.y).toBeCloseTo(0, 2);
    const f = worldPos(scene, 'grp_wheelFront');
    const r = worldPos(scene, 'grp_wheelRear');
    expect((f.z + r.z) / 2).toBeCloseTo(0, 2);
  });

  it('puts the wheel pivot at the wheel centre', () => {
    const wheel = scene.getObjectByName('grp_wheelFront')!;
    const box = new THREE.Box3().setFromObject(wheel);
    const c = box.getCenter(new THREE.Vector3());
    expect(c.distanceTo(worldPos(scene, 'grp_wheelFront'))).toBeLessThan(0.002);
  });

  it('nests the front wheel under the fork slider under the steering', () => {
    const w = scene.getObjectByName('grp_wheelFront')!;
    expect(w.parent?.name).toBe('grp_forkSlider');
    expect(w.parent?.parent?.name).toBe('grp_steer');
    expect(scene.getObjectByName('grp_wheelRear')!.parent?.name).toBe('grp_swingarm');
  });

  it('deletes the logo and adds no geometry', async () => {
    const names: string[] = [];
    scene.traverse((o) => names.push(o.name));
    expect(names.some((n) => /^logo/.test(n))).toBe(false);
    const before = triangles(await loadGlbScene(TOY));
    expect(triangles(scene)).toBe(before - 2);
    expect(result.triangles).toBe(before - 2);
  });

  it('writes a valid rig file whose axles match the model', async () => {
    const rig = BikeRigSchema.parse(JSON.parse(await readFile(path.join(out, 'rig.json'), 'utf8')));
    expect(rig.wheelbaseM).toBeCloseTo(1.43, 3);
    expect(rig.wheelRadiusFront).toBeCloseTo(0.3, 2);
    expect(new THREE.Vector3(...rig.axleFront).distanceTo(worldPos(scene, 'grp_wheelFront'))).toBeLessThan(0.002);
    // The steering axis leans back: its top is behind (+Z) the bottom, about 25 degrees from vertical.
    const tilt = THREE.MathUtils.radToDeg(Math.acos(Math.abs(rig.steerAxis.dir[1])));
    expect(tilt).toBeGreaterThan(22);
    expect(tilt).toBeLessThan(28);
    expect(rig.points.gripLeft[0]).toBeLessThan(rig.points.gripRight[0]);
    expect(rig.points.seat[1]).toBeGreaterThan(0.5);
    expect(rig.groups).toEqual(expect.arrayContaining(['wheelFront', 'wheelRear', 'steer', 'forkSlider', 'swingarm']));
  });

  it('grip points sit at the middle of each grip, not the bar end, with the grip axis pointing out', async () => {
    const rig = BikeRigSchema.parse(result.rig);
    // Toy grips (real scale): 13 cm long, from 0.22 m to 0.35 m either side of the centreline.
    for (const [p, a, sign] of [[rig.points.gripLeft, rig.gripAxisLeft!, -1], [rig.points.gripRight, rig.gripAxisRight!, 1]] as const) {
      expect(p[0] * sign).toBeCloseTo(0.285, 2);
      expect(a[0] * sign).toBeGreaterThan(0.99);
    }
  });

  it('peg points sit on the top of each peg\'s middle', async () => {
    const rig = BikeRigSchema.parse(result.rig);
    // Toy pegs (real scale): 7.5 cm long, centred 0.175 m out, radius 1.5 cm, axle 0.35 m up.
    expect(rig.points.pegLeft[0]).toBeCloseTo(-0.175, 2);
    expect(rig.points.pegRight[0]).toBeCloseTo(0.175, 2);
    expect(rig.points.pegLeft[1]).toBeCloseTo(0.365, 2);
  });

  it('measures the seat surface along the centreline', async () => {
    const rig = BikeRigSchema.parse(result.rig);
    const prof = rig.seatProfile!;
    expect(prof.length).toBeGreaterThan(15);
    expect(prof[prof.length - 1]![0] - prof[0]![0]).toBeGreaterThan(0.4);
    for (const [, y] of prof) expect(y).toBeCloseTo(0.825, 2);
  });

  it('measures the kickstand: hinge at the end nearer the middle, on the left, and it reaches the ground parked', () => {
    const rig = BikeRigSchema.parse(result.rig);
    const k = rig.kickstand!;
    expect(k.pivot[0]).toBeLessThan(0); // the rider's left
    expect(Math.abs(k.pivot[2])).toBeLessThan(Math.abs(k.foot[2]));
    expect(Math.hypot(...k.hinge)).toBeCloseTo(1, 4);
    const a = kickstandAngle(rig, (-PARK_LEAN_DEG * Math.PI) / 180);
    expect(a).not.toBeNull();
    expect(a!).toBeGreaterThan(0.5);
    expect(scene.getObjectByName('grp_kickstand')!.position.toArray().map((v) => +v.toFixed(4))).toEqual(k.pivot.map((v) => +v.toFixed(4)));
  });

  it('refuses a map whose forward axis disagrees with the wheels', async () => {
    await expect(runRecipe('bike', TOY, { ...MAP, forward: '-X' }, out, { exe })).rejects.toThrow(/forward/);
  }, 120_000);

  it('static recipe: stands the model on the ground, centred, with every triangle kept', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'static é '));
    try {
      const r = await runRecipe('static', TOY, null, dir, { exe });
      expect(r.rig).toBeNull();
      const s = await loadGlbScene(r.glb);
      const box = new THREE.Box3().setFromObject(s);
      expect(box.min.y).toBeCloseTo(0, 3);
      expect((box.min.x + box.max.x) / 2).toBeCloseTo(0, 3);
      expect((box.min.z + box.max.z) / 2).toBeCloseTo(0, 3);
      expect(triangles(s)).toBe(triangles(await loadGlbScene(TOY)));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

const FUSED = path.join(FIXTURES, 'world', 'toy-fused.glb');
const FUSED_MAP = BikeMapSchema.parse({
  wheelbaseM: 1.43,
  forward: '+X',
  up: '+Y',
  steerLockDeg: 28,
  parts: {
    wheelFront: ['@wheelFront$'],
    wheelRear: ['@wheelRear$'],
    steer: ['^handlebars', '^lower clamps'],
    forkSlider: ['^Forks_9$'], // the fork tubes' parent node
    swingarm: ['@swingarm$'],
  },
  split: [
    {
      node: '^body_Paint',
      boxes: {
        wheelFront: [[[0.8, 0.4, -0.3], [2.1, 1.8, 0.3]]],
        wheelRear: [[[-2.1, 0.4, -0.3], [-0.8, 1.8, 0.3]]],
        swingarm: [[[-1.2, 0.9, -0.3], [-0.3, 1.3, 0.3]]],
        logo: [[[0.1, 1.5, 0.15], [0.3, 1.7, 0.35]]],
      },
    },
  ],
  logos: ['^logo'],
  logoPaint: [{ material: 'Tank', uv: [0.25, 0.25, 0.5, 0.5] }],
  faceMaterial: [{ node: '^seat', boxes: [[[-1, 2, -0.3], [-0.5, 2.2, 0.3]]], material: 'Tank' }],
  materials: { Paint: { color: '#1e4b9a', metallic: 0.35, roughness: 0.28 } },
  points: { seat: ['^seat'], gripLeft: ['^grips'], gripRight: ['^grips'], pegLeft: ['^peg'], pegRight: ['^peg'] },
  physics: { forkTravelM: 0.29 },
});

async function glbJson(glb: string) {
  const buf = await readFile(glb);
  const jsonLen = buf.readUInt32LE(12);
  return { buf, jsonLen, json: JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) };
}

/** The base-colour (or metallic-roughness) PNG of a material inside a GLB. */
async function materialImage(glb: string, material: string, slot: 'baseColorTexture' | 'metallicRoughnessTexture' = 'baseColorTexture'): Promise<Buffer> {
  const { buf, jsonLen, json } = await glbJson(glb);
  const bin = buf.subarray(20 + jsonLen + 8);
  const mat = json.materials.find((m: { name: string }) => m.name === material);
  const tex = json.textures[mat.pbrMetallicRoughness[slot].index];
  const bv = json.bufferViews[json.images[tex.source].bufferView];
  return Buffer.from(bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength));
}

describe.skipIf(!process.env.SHORTSMITH_TEST_BLENDER)('bike recipe on a model grouped by material (needs Blender)', () => {
  const exe = process.env.SHORTSMITH_TEST_BLENDER!;
  let out: string;
  let result: Awaited<ReturnType<typeof runRecipe>>;
  let scene: THREE.Object3D;
  beforeAll(async () => {
    out = await mkdtemp(path.join(tmpdir(), 'fused '));
    result = await runRecipe('bike', FUSED, FUSED_MAP, out, { exe });
    scene = await loadGlbScene(result.glb);
  }, 120_000);
  afterAll(async () => {
    await rm(out, { recursive: true, force: true });
  });

  it('split hands each loose piece to the part whose box holds its centre', () => {
    const rig = BikeRigSchema.parse(result.rig);
    for (const [grp, axle] of [['grp_wheelFront', rig.axleFront], ['grp_wheelRear', rig.axleRear]] as const) {
      const g = scene.getObjectByName(grp)!;
      const box = new THREE.Box3().setFromObject(g);
      const c = box.getCenter(new THREE.Vector3());
      expect(c.distanceTo(new THREE.Vector3(...axle)), grp).toBeLessThan(0.02);
      expect(box.max.y - box.min.y, grp).toBeCloseTo(rig.wheelRadiusFront * 2, 1);
    }
    // The frame stayed out of every moving group; the swingarm piece went to the swingarm.
    const sw = new THREE.Box3().setFromObject(scene.getObjectByName('grp_swingarm')!);
    expect(sw.max.z - sw.min.z).toBeGreaterThan(0.6);
    const steer = new THREE.Box3().setFromObject(scene.getObjectByName('grp_steer')!);
    expect(steer.min.z).toBeLessThan(-0.3); // only the front end, not the frame at the middle
    expect(steer.max.z).toBeLessThan(0);
  });

  it('forkTravelM and steerLockDeg come from the map', () => {
    const rig = BikeRigSchema.parse(result.rig);
    expect(rig.forkTravelM).toBe(0.29);
    expect(rig.steerLockDeg).toBe(28);
  });

  it('logo paint leaves no red pixel in the logo rectangle and keeps the pixels outside it', async () => {
    const img = pngPixels(await materialImage(result.glb, 'Tank'));
    let red = 0;
    for (let y = 16; y < 32; y++) for (let x = 16; x < 32; x++) if (img.at(x, y)[0] > 150 && img.at(x, y)[1] < 80) red++;
    expect(red).toBe(0);
    const [r, g, b] = img.at(20, 20);
    expect(Math.abs(r - g)).toBeLessThan(10);
    expect(Math.abs(g - b)).toBeLessThan(10);
    expect(img.at(50, 50)).toEqual(img.at(5, 5));
  });

  it('logo paint also clears the logo from the material\'s other maps (its gloss map here)', async () => {
    const img = pngPixels(await materialImage(result.glb, 'Tank', 'metallicRoughnessTexture'));
    expect(img.at(20, 20)).toEqual(img.at(5, 5));
    expect(img.at(31, 31)).toEqual(img.at(5, 5));
  });

  it('a badge split out of a part as "logo" is deleted', () => {
    const names: string[] = [];
    scene.traverse((o) => names.push(o.name));
    expect(names.some((n) => /@logo/.test(n))).toBe(false);
    expect(names).toContain('body_Paint_0');
  });

  it('materials get the map\'s plain paint and finish', async () => {
    const { json } = await glbJson(result.glb);
    const paint = json.materials.find((m: { name: string }) => m.name === 'Paint').pbrMetallicRoughness;
    const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    [0x1e, 0x4b, 0x9a].forEach((c, i) => expect(paint.baseColorFactor[i]).toBeCloseTo(lin(c / 255), 3));
    expect(paint.metallicFactor).toBeCloseTo(0.35, 3);
    expect(paint.roughnessFactor).toBeCloseTo(0.28, 3);
  });

  it('faces inside a faceMaterial box take that material, the rest keep theirs', async () => {
    const { json } = await glbJson(result.glb);
    const seat = json.nodes.find((n: { name: string }) => /^seat/.test(n.name));
    const mats = json.meshes[seat.mesh].primitives.map((p: { material?: number }) => (p.material === undefined ? null : json.materials[p.material].name));
    expect(mats).toContain('Tank');
    expect(mats.length).toBe(2);
  });

  it('a faceMaterial box that holds no face, or names a missing material, fails', async () => {
    const off = { ...FUSED_MAP, faceMaterial: [{ node: '^seat', boxes: [[[5, 5, 5], [6, 6, 6]]] as [[number, number, number], [number, number, number]][], material: 'Tank' }] };
    await expect(runRecipe('bike', FUSED, off, out, { exe })).rejects.toThrow(/faceMaterial: no face of "\^seat" is inside its boxes/);
    await expect(runRecipe('bike', FUSED, { ...FUSED_MAP, materials: { Chrome: { roughness: 0.2 } } }, out, { exe })).rejects.toThrow(/materials: the model has no material "Chrome"/);
  }, 240_000);

  it('a split box that catches no piece fails naming the box', async () => {
    const bad = { ...FUSED_MAP, split: [{ node: '^body_Paint', boxes: { ...FUSED_MAP.split![0]!.boxes, kickstand: [[[5, 5, 5], [6, 6, 6]]] as [[number, number, number], [number, number, number]][] } }] };
    await expect(runRecipe('bike', FUSED, bad, out, { exe })).rejects.toThrow(/split box "kickstand" on .*body_Paint.* caught no piece/);
  }, 120_000);

  it('a piece inside two boxes fails naming the piece', async () => {
    const boxes = { ...FUSED_MAP.split![0]!.boxes, chain: [[[0.8, 0.4, -0.3], [2.1, 1.8, 0.3]]] as [[number, number, number], [number, number, number]][] };
    await expect(runRecipe('bike', FUSED, { ...FUSED_MAP, split: [{ node: '^body_Paint', boxes }] }, out, { exe })).rejects.toThrow(/piece of body_Paint_0 at .* is in the boxes of both wheelFront and chain/);
  }, 120_000);
});

describe.skipIf(!process.env.SHORTSMITH_TEST_BLENDER)('static recipe for a set (needs Blender)', () => {
  const exe = process.env.SHORTSMITH_TEST_BLENDER!;
  const view = (eye: [number, number, number]) => ({ eye, look: [-0.4, 2.15, 0] as [number, number, number], fovDeg: 40 });
  const spot = { at: [-0.4, 2.15, 0] as [number, number, number], headingDeg: 180, views: { wide: view([1.6, 3.15, 0]), close: view([0.6, 2.65, 0]), low: view([0.6, 2.2, 0]) } };
  const SET = { floor: ['^seat'], logos: [], repaint: { Tank: '#336699' }, spots: { 'bay-1': spot } };

  it('puts the floor top at y 0 with its middle at the origin, paints labels plain and moves the spots with it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'set '));
    try {
      const r = await runRecipe('static', FUSED, SET as never, dir, { exe });
      const s = await loadGlbScene(r.glb);
      const seat = new THREE.Box3().setFromObject(s.getObjectByName('seat_Leather_0')!);
      expect(seat.max.y).toBeCloseTo(0, 3);
      expect((seat.min.x + seat.max.x) / 2).toBeCloseTo(0, 3);
      expect((seat.min.z + seat.max.z) / 2).toBeCloseTo(0, 3);
      expect(r.spots!['bay-1']!.at.map((v) => +v.toFixed(3))).toEqual([0, 0, 0]);
      expect(r.spots!['bay-1']!.views.wide.eye.map((v) => +v.toFixed(3))).toEqual([2, 1, 0]);
      const buf = await readFile(r.glb);
      const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
      const tank = json.materials.find((m: { name: string }) => m.name === 'Tank');
      expect(tank.pbrMetallicRoughness.baseColorTexture).toBeUndefined();
      expect(tank.pbrMetallicRoughness.baseColorFactor[2]).toBeGreaterThan(tank.pbrMetallicRoughness.baseColorFactor[0]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
