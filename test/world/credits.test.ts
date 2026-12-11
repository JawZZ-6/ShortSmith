import { cp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creditsText, writeCredits } from '../../src/world/credits.ts';
import { projectDir } from '../../src/config.ts';
import { SceneSchema } from '../../src/scene/schema.ts';
import { makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
async function canon(id: string, title: string, author: string, source: string) {
  const dir = path.join(ws.home, 'library', id);
  await cp(path.join(ws.home, 'library', 'box-01'), dir, { recursive: true });
  const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
  Object.assign(meta, { id, canon: { slot: id, sourceSha: 'x', recipe: 'static', recipeVersion: '1', credit: { title, author, source, license: 'CC-BY-4.0' } } });
  await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
}
beforeEach(async () => {
  ws = await setupWorkspace('credits');
  await canon('bike-naked', 'Three Cylinder Naked Street Bike', 'Jamie Hamel-Smith', 'https://sketchfab.com/3d-models/bike-1');
  await canon('garage', 'Garage', 'Connections XR', 'https://sketchfab.com/3d-models/garage-2');
});
afterEach(async () => {
  await ws.cleanup();
});

const scene = (assets: string[]) =>
  SceneSchema.parse(
    withWorld({
      version: 1,
      format: { width: 1080, height: 1920, fps: 30, duration: 2 },
      objects: assets.map((a, i) => ({ id: `o${i}`, asset: a, transform: { position: [i, 0, 0] } })),
      camera: [{ shot: 's', from: 0, to: 2, type: 'static', position: [0, 1, 5], lookAt: [0, 0, 0] }],
    }),
  );

describe('credits for canon assets', () => {
  it('lists each canon model once with title, author, link and licence, and nothing else', async () => {
    const text = await creditsText(scene(['lib:bike-naked', 'lib:garage', 'lib:bike-naked', 'lib:box-01']));
    expect(text).toContain('"Three Cylinder Naked Street Bike" by Jamie Hamel-Smith');
    expect(text).toContain('https://sketchfab.com/3d-models/bike-1');
    expect(text).toContain('"Garage" by Connections XR');
    expect(text.match(/CC BY 4\.0/g)).toHaveLength(2);
    expect(text.match(/Three Cylinder/g)).toHaveLength(1);
    expect(text).not.toMatch(/box/i);
  });

  it('writes out/credits.txt next to the final, and no file when no canon model is used', async () => {
    const id = await makeProject(scene(['lib:garage']));
    const file = await writeCredits(id, scene(['lib:garage']));
    expect(file).toBe(path.join(projectDir(id), 'out', 'credits.txt'));
    expect(await readFile(file!, 'utf8')).toMatch(/Garage/);
    const id2 = await makeProject(scene(['lib:box-01']), 'plain');
    expect(await writeCredits(id2, scene(['lib:box-01']))).toBeNull();
    expect(existsSync(path.join(projectDir(id2), 'out', 'credits.txt'))).toBe(false);
  });

  it('also credits a non-canon CC BY model (e.g. from Poly Pizza), but not CC0 ones', async () => {
    const dir = path.join(ws.home, 'library', 'cone-01');
    await cp(path.join(ws.home, 'library', 'box-01'), dir, { recursive: true });
    const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
    Object.assign(meta, { id: 'cone-01', name: 'Traffic cone', license: 'CC-BY-4.0: "Traffic Cone" by Jo Maker (https://poly.pizza/m/abc)' });
    await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
    const text = await creditsText(scene(['lib:cone-01', 'lib:box-01']));
    expect(text).toContain('"Traffic Cone" by Jo Maker');
    expect(text).toContain('https://poly.pizza/m/abc');
    expect(text).toContain('Licensed under CC BY 4.0');
    expect(text).not.toMatch(/box/i);
  });

  it('credits J: the Rocketbox avatar under MIT, and the helmet and boots he wears', async () => {
    const dir = path.join(ws.home, 'library', 'j');
    await cp(path.join(ws.home, 'library', 'box-01'), dir, { recursive: true });
    const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
    Object.assign(meta, {
      id: 'j', license: 'MIT',
      canon: {
        slot: 'j', sourceSha: 'c', recipe: 'rider', recipeVersion: '1', bikes: [],
        credit: { title: 'Microsoft Rocketbox avatar Male_Adult_07', author: 'Microsoft', source: 'https://github.com/microsoft/Microsoft-Rocketbox', license: 'MIT' },
        gear: [{ title: 'Alpinestars Supertech R10', author: 'Gratisphile', source: 'https://sketchfab.com/3d-models/helmet-1', license: 'CC-BY-4.0' }],
      },
    });
    await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
    const text = await creditsText(scene(['lib:j']));
    expect(text).toContain('"Microsoft Rocketbox avatar Male_Adult_07" by Microsoft');
    expect(text).toContain('Licensed under the MIT licence');
    expect(text).toContain('"Alpinestars Supertech R10" by Gratisphile');
    expect(text).toContain('https://sketchfab.com/3d-models/helmet-1');
  });
});

