import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readGlbJson, scanInbox } from '../../src/world/inbox.ts';
import { WorldManifestSchema, type WorldManifest } from '../../src/world/manifest.ts';
import { sketchfabExtras, writeGlb } from '../helpers/glb.ts';

const GARAGE = 'https://sketchfab.com/3d-models/garage-de7a8dd4309e461cbc99be85f928b480';
const STAND = 'https://sketchfab.com/3d-models/bike-paddock-stand-c579f8aa34ef4f3f83248a7d4e0ea38c';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'inbox é '));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const sha = async (f: string) => createHash('sha256').update(await readFile(f)).digest('hex');

function manifest(garageSha: string, standSha = '0'.repeat(64)): WorldManifest {
  const base = { author: 'x', license: 'CC-BY-4.0', recipe: 'static' };
  return WorldManifestSchema.parse({
    version: 1,
    slots: [
      { ...base, id: 'garage', kind: 'set', source: GARAGE, title: 'Garage', sha256: garageSha },
      { ...base, id: 'prop-paddock-stand', kind: 'prop', source: STAND, title: 'Stand', sha256: standSha },
    ],
  });
}

describe('scanInbox', () => {
  it('reads only the JSON chunk of a GLB', async () => {
    const f = path.join(dir, 'a.glb');
    await writeGlb(f, { extras: sketchfabExtras(GARAGE), nodes: ['Floor'] });
    const j = await readGlbJson(f);
    expect(j.asset.extras?.source).toBe(GARAGE);
    expect(j.nodes?.[0]?.name).toBe('Floor');
  });

  it('finds a renamed file by its Sketchfab link', async () => {
    const f = path.join(dir, 'garage (1).glb');
    await writeGlb(f, { extras: sketchfabExtras(GARAGE) });
    const st = await scanInbox(dir, manifest(await sha(f)));
    const g = st.find((s) => s.slot === 'garage')!;
    expect(g.state).toBe('ready');
    expect(g.file).toBe(f);
  });

  it('reports changed when the hash differs', async () => {
    await writeGlb(path.join(dir, 'garage.glb'), { extras: sketchfabExtras(GARAGE) });
    const g = (await scanInbox(dir, manifest('1'.repeat(64)))).find((s) => s.slot === 'garage')!;
    expect(g.state).toBe('changed');
    expect(g.message).toMatch(/differs from the one the recipe was tested on/);
  });

  it('refuses an original-format folder', async () => {
    await writeGlb(path.join(dir, 'x', 'source', 'model.glb'), { nodes: ['a'] });
    const st = await scanInbox(dir, manifest('1'.repeat(64)));
    expect(st.find((s) => s.slot === 'garage')!.state).toBe('missing');
    const stray = st.find((s) => s.state === 'no-credit')!;
    expect(stray.file).toMatch(/model\.glb$/);
    expect(stray.message).toMatch(/download the GLB version/);
  });

  it('reports wrong-licence even when the link matches', async () => {
    const f = path.join(dir, 'garage.glb');
    await writeGlb(f, { extras: sketchfabExtras(GARAGE, 'CC-BY-NC-4.0 (http://creativecommons.org/licenses/by-nc/4.0/)') });
    const g = (await scanInbox(dir, manifest(await sha(f)))).find((s) => s.slot === 'garage')!;
    expect(g.state).toBe('wrong-licence');
    expect(g.message).toMatch(/CC-BY-NC-4.0/);
  });

  it('missing when absent', async () => {
    const st = await scanInbox(dir, manifest('1'.repeat(64)));
    expect(st.map((s) => s.state)).toEqual(['missing', 'missing']);
    expect(st[1]!.message).toContain(STAND);
    expect(st[1]!.message).toContain('(GLB)');
  });

  it('a glTF zip or .gltf file is pointed back to the GLB download', async () => {
    const { writeFile, mkdir } = await import('node:fs/promises');
    await writeFile(path.join(dir, 'garage.zip'), 'PK');
    await mkdir(path.join(dir, 'garage'));
    await writeFile(path.join(dir, 'garage', 'scene.gltf'), '{}');
    const st = await scanInbox(dir, manifest('1'.repeat(64)));
    const stray = st.filter((s) => s.state === 'no-credit');
    expect(stray).toHaveLength(2);
    for (const s of stray) expect(s.message).toMatch(/download the GLB version/);
  });

  it('a missing inbox folder reports every slot missing', async () => {
    const st = await scanInbox(path.join(dir, 'nope'), manifest('1'.repeat(64)));
    expect(st.every((s) => s.state === 'missing')).toBe(true);
  });

  it('the rider slot is not looked for in the inbox (the plugin downloads it)', async () => {
    const m = manifest('1'.repeat(64));
    const withJ = WorldManifestSchema.parse({ ...m, slots: [...m.slots, { id: 'j', kind: 'rider', recipe: 'rider', license: 'MIT', title: 'J', author: 'Microsoft', source: 'https://github.com/microsoft/Microsoft-Rocketbox', commit: 'abc', heightM: 1.78, gear: { helmet: 'h', boots: 'b' }, paint: { helmet: '#000000', glass: '#000000' }, files: [{ path: 'a.fbx', sha256: '2'.repeat(64) }] }] });
    const st = await scanInbox(dir, withJ);
    expect(st.map((s) => s.slot)).not.toContain('j');
  });

  it.skipIf(process.platform === 'win32')('a symlinked download is found too', async () => {
    const { symlink, mkdir } = await import('node:fs/promises');
    const real = path.join(dir, 'elsewhere');
    await mkdir(real);
    await writeGlb(path.join(real, 'garage.glb'), { extras: sketchfabExtras(GARAGE), nodes: ['Floor'] });
    const inbox = path.join(dir, 'inbox');
    await mkdir(inbox);
    await symlink(path.join(real, 'garage.glb'), path.join(inbox, 'garage.glb'));
    const st = await scanInbox(inbox, manifest(await sha(path.join(real, 'garage.glb'))));
    expect(st[0]!.state).toBe('ready');
  });
});

