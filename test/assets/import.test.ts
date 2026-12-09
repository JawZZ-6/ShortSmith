// @gpu — imports run in the bakery page (headless Chromium).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { collectImportFiles, importFile } from '../../src/assets/import-file.ts';
import { readAsset } from '../../src/library/read.ts';
import { FIXTURES, setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('import');
});
afterEach(async () => {
  await ws.cleanup();
});

const common = { tags: ['test'], license: 'CC0-1.0' };

describe('collectImportFiles', () => {
  it('refuses relative paths, unsupported types and missing files', async () => {
    await expect(collectImportFiles('box.glb')).rejects.toThrow(/absolute/);
    const obj = path.join(ws.home, 'model.obj');
    await writeFile(obj, 'v 0 0 0');
    await expect(collectImportFiles(obj)).rejects.toThrow(/\.glb, \.gltf or \.fbx/);
    await expect(collectImportFiles(path.join(ws.home, 'nope.glb'))).rejects.toThrow(/not found/);
  });

  it('refuses a .gltf whose buffer points outside its folder', async () => {
    const dir = path.join(ws.home, 'models', 'evil');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(ws.home, 'models', 'x.bin'), Buffer.alloc(12));
    const gltf = path.join(dir, 'evil.gltf');
    await writeFile(gltf, JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: '../x.bin', byteLength: 12 }] }));
    await expect(collectImportFiles(gltf)).rejects.toThrow(/outside/);
    await writeFile(gltf, JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'C:/Windows/win.ini' }] }));
    await expect(collectImportFiles(gltf)).rejects.toThrow(/outside|relative/);
  });

  it('collects a .gltf with its buffer and textures', async () => {
    const dir = path.join(ws.home, 'models', 'ok');
    await mkdir(path.join(dir, 'tex'), { recursive: true });
    await writeFile(path.join(dir, 'm.bin'), Buffer.alloc(12));
    await writeFile(path.join(dir, 'tex', 'a b.png'), Buffer.alloc(4));
    const gltf = path.join(dir, 'm.gltf');
    await writeFile(gltf, JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'm.bin', byteLength: 12 }], images: [{ uri: 'tex/a%20b.png' }, { uri: 'data:image/png;base64,AA==' }] }));
    const r = await collectImportFiles(gltf);
    expect(r.main).toBe('m.gltf');
    expect(Object.keys(r.files).sort()).toEqual(['m.bin', 'm.gltf', 'tex/a b.png']);
  });

  it('takes only the textures an .fbx names, not every image in its folder (it may sit in Downloads)', async () => {
    const dir = path.join(ws.home, 'Downloads');
    await mkdir(dir, { recursive: true });
    const fbx = path.join(dir, 'Crate.fbx');
    const cube = await readFile(path.join(FIXTURES, 'fbx', 'cube.fbx'), 'utf8');
    await writeFile(fbx, cube + '\n; Texture: RelativeFilename: "textures\\\\Wood.PNG"\n');
    await writeFile(path.join(dir, 'Wood.PNG'), Buffer.alloc(4));
    await writeFile(path.join(dir, 'holiday photo.jpg'), Buffer.alloc(4));
    const r = await collectImportFiles(fbx);
    expect(Object.keys(r.files).sort()).toEqual(['Crate.fbx', 'Wood.PNG']);
  });
});

describe('importFile', () => {
  it('imports a .glb into the library', async () => {
    const src = path.join(ws.home, 'downloads', 'Box.glb');
    await mkdir(path.dirname(src), { recursive: true });
    await copyFile(path.join(FIXTURES, 'library', 'box-01', 'model.glb'), src);
    const meta = await importFile({ path: src, name: 'Imported box', ...common });
    expect(meta).toMatchObject({ id: 'imported-box-01', source: 'user', license: 'CC0-1.0', kind: 'object' });
    const { modelPath } = await readAsset(meta.id);
    expect((await readFile(modelPath)).subarray(0, 4).toString()).toBe('glTF');
  }, 60_000);

  it('converts the hand-written FBX cube to a GLB about 0.4 m tall', async () => {
    const meta = await importFile({ path: path.join(FIXTURES, 'fbx', 'cube.fbx'), name: 'FBX cube', ...common });
    expect(meta.stats!.height_m).toBeCloseTo(0.4, 2);
    expect(meta.stats!.width_m).toBeCloseTo(0.4, 2);
    expect(meta.stats!.triangles).toBe(12);
  }, 60_000);

  it('refuses a model with no mesh (an animation-only file) and says to download it with its skin', async () => {
    const src = path.join(ws.home, 'downloads', 'Walking.gltf');
    await mkdir(path.dirname(src), { recursive: true });
    await writeFile(src, JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'mixamorigHips' }] }));
    await expect(importFile({ path: src, name: 'Walking', ...common })).rejects.toThrow(/no mesh.*With Skin/s);
  }, 60_000);

  it('scales to heightM when given', async () => {
    const meta = await importFile({ path: path.join(FIXTURES, 'fbx', 'cube.fbx'), name: 'Tall cube', heightM: 2, ...common });
    expect(meta.stats!.height_m).toBeCloseTo(2, 2);
  }, 60_000);
});
