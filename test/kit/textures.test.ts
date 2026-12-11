import { existsSync } from 'node:fs';
import { readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readZip } from '../../src/util/zip.ts';
import { ensureKitMaterials, KIT_TEXTURE_SETS, kitMaterialFiles, materialsDir, STUDIO_HDRI } from '../../src/kit/textures.ts';
import { makeZip } from '../helpers/zip.ts';
import { setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('kit-textures');
  await rm(materialsDir(), { recursive: true, force: true });
});
afterEach(async () => ws.cleanup());

const SETS = Object.values(KIT_TEXTURE_SETS) as string[];
const zipFor = (id: string, maps = ['Color', 'NormalGL', 'Roughness']) =>
  makeZip(Object.fromEntries([...maps.map((m) => [`${id}_1K-JPG_${m}.jpg`, `${id}-${m}`]), [`${id}_1K-JPG.blend`, 'x']]));
const HDR = Buffer.from('#?RADIANCE\nfake');

function fakeFetch(opts: { missingMap?: string; fail?: boolean } = {}) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(String(url));
    if (opts.fail) throw new Error('getaddrinfo ENOTFOUND ambientcg.com');
    const u = String(url);
    const acg = u.match(/file=(\w+)_1K-JPG\.zip/);
    if (acg) {
      const maps = ['Color', 'NormalGL', 'Roughness'].filter((m) => m !== opts.missingMap);
      return new Response(new Uint8Array(zipFor(acg[1], maps)));
    }
    if (u.endsWith(`/files/${STUDIO_HDRI}`)) return Response.json({ hdri: { '1k': { hdr: { url: 'https://dl.polyhaven.org/x/studio_1k.hdr', size: HDR.length } } } });
    if (u.endsWith('studio_1k.hdr')) return new Response(new Uint8Array(HDR));
    return new Response('nope', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('zip reading', () => {
  it('reads stored and deflated entries by name', () => {
    const z = readZip(makeZip({ 'a.txt': 'hello', 'b.bin': Buffer.alloc(5000, 7) }, ['a.txt']));
    expect(z.get('a.txt')!.toString()).toBe('hello');
    expect(z.get('b.bin')!.equals(Buffer.alloc(5000, 7))).toBe(true);
  });
});

describe('kit materials', () => {
  it('downloads every texture set and the studio HDRI once', async () => {
    const { f, calls } = fakeFetch();
    const r = await ensureKitMaterials({ fetch: f });
    expect(r.downloaded.sort()).toEqual([...SETS, STUDIO_HDRI].sort());
    for (const id of SETS) {
      for (const m of ['color', 'normal', 'roughness']) expect(existsSync(path.join(materialsDir(), id, `${m}.jpg`)), `${id} ${m}`).toBe(true);
      const src = JSON.parse(await readFile(path.join(materialsDir(), id, 'source.json'), 'utf8'));
      expect(src).toMatchObject({ id, license: 'CC0-1.0' });
    }
    expect(await readFile(path.join(materialsDir(), id0(), 'normal.jpg'), 'utf8')).toBe(`${id0()}-NormalGL`);
    expect(kitMaterialFiles().missing).toEqual([]);
    const n = calls.length;
    expect((await ensureKitMaterials({ fetch: f })).downloaded).toEqual([]);
    expect(calls.length).toBe(n);
  });

  it('fetches a half-downloaded set again', async () => {
    await mkdir(path.join(materialsDir(), id0()), { recursive: true });
    await writeFile(path.join(materialsDir(), id0(), 'color.jpg'), 'old');
    expect(kitMaterialFiles().missing).toContain(id0());
    const { f } = fakeFetch();
    expect((await ensureKitMaterials({ fetch: f })).downloaded).toContain(id0());
  });

  it('a zip without a map fails naming the set and the map', async () => {
    const { f } = fakeFetch({ missingMap: 'NormalGL' });
    await expect(ensureKitMaterials({ fetch: f })).rejects.toThrow(/Metal\w+.*NormalGL/);
  });

  it('without internet it says it needs it once', async () => {
    const { f } = fakeFetch({ fail: true });
    await expect(ensureKitMaterials({ fetch: f })).rejects.toThrow(/needs the internet once[\s\S]*ambientCG/);
  });
});

function id0(): string {
  return SETS[0];
}
