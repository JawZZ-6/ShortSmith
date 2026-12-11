import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadScene, validateScene } from '../../src/scene/validate.ts';
import { GENERIC_RIG } from '../../src/world/bike-motion.ts';
import { resolveGarageRefs, resolveSpot, resolveView, type Spots } from '../../src/world/spots.ts';
import { makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';

const view = (eye: [number, number, number], look: [number, number, number]) => ({ eye, look, fovDeg: 40 });
const spot = (x: number, heading: number) => ({ at: [x, 0, 0] as [number, number, number], headingDeg: heading, views: { wide: view([x, 1.5, 3], [x, 0.6, 0]), close: view([x + 1, 1, 1], [x, 0.6, 0]), low: view([x + 1, 0.3, 1], [x, 0.5, 0]) } });
const SPOTS: Spots = { 'bay-1': spot(-1, 180), 'bay-2': spot(0, 180), 'bay-3': spot(1, 180), workbench: spot(2, 0), 'tool-wall': spot(3, 0), door: spot(0, 0) };

describe('garage spots', () => {
  it('an unknown spot or view is refused with the real names', () => {
    expect(() => resolveSpot(SPOTS, 'bay-4')).toThrow(/no spot "bay-4" \(spots: bay-1, bay-2, bay-3, workbench, tool-wall, door\)/);
    expect(() => resolveView(SPOTS, 'bay-1.top')).toThrow(/no view "bay-1.top" \(views: bay-1.wide, bay-1.close, bay-1.low, bay-2.wide/);
    expect(() => resolveView(SPOTS, 'bay-1')).toThrow(/no view "bay-1"/);
  });

  it('an object at garage:bay-2 stands at the bay facing its heading; a spot shot becomes a held shot', () => {
    const s = { objects: [{ id: 'g', asset: 'lib:garage', transform: { position: [0, 0, 0] } }, { id: 'm', asset: 'lib:bike-naked', at: 'garage:bay-2', bike: { parked: true } }], camera: [{ shot: 'a', from: 0, to: 2, type: 'spot', spot: 'bay-2.close', push: 0.05 }] };
    expect(resolveGarageRefs(s, SPOTS)).toEqual([]);
    expect(s.objects[1]).toEqual({ id: 'm', asset: 'lib:bike-naked', bike: { parked: true }, transform: { position: [0, 0, 0], rotation: [0, 180, 0] } });
    expect(s.camera[0]).toEqual({ shot: 'a', from: 0, to: 2, type: 'static', position: [1, 1, 1], lookAt: [0, 0.6, 0], fov: 40, push: 0.05 });
  });

  it('spots move and turn with the garage object', () => {
    const s = { objects: [{ id: 'g', asset: 'lib:garage', transform: { position: [10, 0, 5], rotation: [0, 90, 0] } }, { id: 'm', asset: 'lib:bike-naked', at: 'garage:bay-3', bike: { parked: true } }], camera: [] };
    expect(resolveGarageRefs(s, SPOTS)).toEqual([]);
    // bay-3 at x = 1 in the garage; the garage turned 90° left: +X goes to -Z.
    expect((s.objects[1] as { transform: unknown }).transform).toEqual({ position: [10, 0, 4], rotation: [0, 270, 0] });
  });

  it('refuses garage references without the garage, or a riding bike placed in a bay', () => {
    const at = { id: 'm', asset: 'lib:bike-naked', at: 'garage:bay-1', bike: { path: [[0, 0, 0], [0, 0, -5]], speed: [{ t: 0, kmh: 10 }] } };
    expect(resolveGarageRefs({ objects: [at], camera: [] }, null)[0]!.message).toMatch(/the garage is not installed/);
    expect(resolveGarageRefs({ objects: [{ ...at }], camera: [] }, SPOTS)[0]!.message).toMatch(/add an object with "asset": "lib:garage"/);
    const s = { objects: [{ id: 'g', asset: 'lib:garage', transform: { position: [0, 0, 0] } }, { ...at }], camera: [] };
    expect(resolveGarageRefs(s, SPOTS)[0]!.message).toMatch(/a riding bike starts where its path starts: begin bike.path at \[-1,0,0\] \(garage:bay-1\), or park it there/);
    const bad = { objects: [{ id: 'g', asset: 'lib:garage', transform: { position: [0, 0, 0] } }, { id: 'x', asset: 'lib:box-01', at: 'bay-1' }], camera: [] };
    expect(resolveGarageRefs(bad, SPOTS)[0]!.message).toMatch(/"garage:<spot>"/);
  });
});

describe('garage spots in a project', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('spots');
    for (const id of ['garage', 'bike-naked']) {
      const dir = path.join(ws.home, 'library', id);
      await cp(path.join(ws.home, 'library', 'box-01'), dir, { recursive: true });
      const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
      meta.id = id;
      const credit = { title: 't', author: 'a', source: 'https://sketchfab.com/x', license: 'CC-BY-4.0' };
      meta.canon = { slot: id, sourceSha: 'x', recipe: id === 'garage' ? 'static' : 'bike', recipeVersion: '1', credit };
      await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
    }
    await writeFile(path.join(ws.home, 'library', 'garage', 'spots.json'), JSON.stringify(SPOTS));
    const kick = { pivot: [-0.13, 0.27, 0.12], foot: [-0.15, 0.26, 0.39], hinge: [0.96, -0.05, 0.27] };
    await writeFile(path.join(ws.home, 'library', 'bike-naked', 'rig.json'), JSON.stringify({ ...GENERIC_RIG, kickstand: kick }));
  });
  afterEach(async () => {
    await ws.cleanup();
  });

  const scene = (cam: string) =>
    withWorld({
      version: 1,
      format: { width: 1080, height: 1920, fps: 30, duration: 2 },
      objects: [
        { id: 'garage', asset: 'lib:garage', transform: { position: [0, 0, 0] } },
        { id: 'moto', asset: 'lib:bike-naked', at: 'garage:bay-1', bike: { parked: true } },
      ],
      camera: [{ shot: 's1', from: 0, to: 2, type: 'spot', spot: cam }],
    });

  it('a parked bike in bay-1 and a bay-1.wide shot validate and load as plain positions', async () => {
    const id = await makeProject(scene('bay-1.wide'));
    const r = await validateScene(id);
    expect(r.errors).toEqual([]);
    const s = await loadScene(id);
    expect(s.objects.find((o) => o.id === 'moto')!.transform).toEqual({ position: [-1, 0, 0], rotation: [0, 180, 0] });
    expect(s.camera[0]).toMatchObject({ type: 'static', position: [-1, 1.5, 3], lookAt: [-1, 0.6, 0], fov: 40 });
  });

  it('an unknown view is refused at validation with the real names', async () => {
    const r = await validateScene(await makeProject(scene('bay-9.wide')));
    expect(r.errors.map((e) => `${e.path}: ${e.message}`).join('\n')).toMatch(/camera\[0\]\.spot: the garage has no view "bay-9.wide" \(views: bay-1.wide/);
  });
});
