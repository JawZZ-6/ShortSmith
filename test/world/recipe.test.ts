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
import { loadGlbScene, triangles, worldPos } from '../helpers/three-glb.ts';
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
