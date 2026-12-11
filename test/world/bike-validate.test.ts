import { cp, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validateScene } from '../../src/scene/validate.ts';
import { GENERIC_RIG } from '../../src/world/bike-motion.ts';
import { makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('bike-validate');
  // A canon bike: the box model with a rig file and canon meta.
  const dir = path.join(ws.home, 'library', 'bike-naked');
  await cp(path.join(ws.home, 'library', 'box-01'), dir, { recursive: true });
  const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
  meta.id = 'bike-naked';
  meta.canon = { slot: 'bike-naked', sourceSha: 'x', recipe: 'bike', recipeVersion: '1', credit: { title: 't', author: 'a', source: 'https://sketchfab.com/x', license: 'CC-BY-4.0' } };
  await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
  await writeFile(path.join(dir, 'rig.json'), JSON.stringify(GENERIC_RIG));
});
afterEach(async () => {
  await ws.cleanup();
});

function scene(asset: string, extra: Record<string, unknown> = {}) {
  return withWorld({
    version: 1,
    format: { width: 1080, height: 1920, fps: 30, duration: 4 },
    objects: [{ id: 'moto', asset, transform: { position: [0, 0, 0] }, bike: { path: [[0, 0, 0], [0, 0, -20]], speed: [{ t: 0, kmh: 20 }] }, ...extra }],
    camera: [{ shot: 's1', from: 0, to: 4, type: 'static', position: [0, 2, 8], lookAt: 'moto' }],
  });
}

describe('validate_scene and bikes', () => {
  it('accepts a bike on a J\'s-world bike', async () => {
    const r = await validateScene(await makeProject(scene('lib:bike-naked')));
    expect(r.errors.filter((e) => /bike/.test(e.path))).toEqual([]);
  });

  it('refuses "bike" on a model that is not a prepared bike', async () => {
    const r = await validateScene(await makeProject(scene('lib:box-01')));
    expect(r.errors.map((e) => e.message).join('\n')).toMatch(/"box-01" is not a J's-world bike/);
  });

  it('refuses a bike that also has a path motion', async () => {
    const r = await validateScene(await makeProject(scene('lib:bike-naked', { motion: [{ type: 'path', points: [[0, 0, 0], [1, 0, 0]], from: 0, to: 1 }] })));
    expect(r.errors.map((e) => e.message).join('\n')).toMatch(/a bike moves along its bike\.path: remove the path motion/);
  });
});
