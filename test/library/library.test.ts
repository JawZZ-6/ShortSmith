import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { libraryDir } from '../../src/config.ts';
import type { AssetMeta } from '../../src/library/read.ts';
import { searchLibrary } from '../../src/library/search.ts';
import { installAsset, listAssets, nextAssetId } from '../../src/library/write.ts';
import { setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('library');
});
afterEach(async () => {
  await ws.cleanup();
});

function meta(id: string, over: Partial<AssetMeta> = {}): AssetMeta {
  return {
    id,
    name: id,
    tags: [],
    kind: 'object',
    source: 'user',
    license: 'CC0-1.0',
    up: 'Y',
    forward: '-Z',
    pivot: 'base',
    animations: [],
    createdAt: '2026-12-08T00:00:00.000Z',
    ...over,
  };
}

describe('library writes', () => {
  it('nextAssetId slugifies and numbers', async () => {
    expect(await nextAssetId('Rubber Duck!')).toBe('rubber-duck-01');
    await installAsset('rubber-duck-01', meta('rubber-duck-01'), { 'model.glb': Buffer.from('x') });
    expect(await nextAssetId('rubber duck')).toBe('rubber-duck-02');
    expect(await nextAssetId('')).toBe('asset-01');
  });

  it('installAsset writes atomically and refuses duplicates', async () => {
    const dir = await installAsset('crate-01', meta('crate-01'), { 'model.glb': Buffer.from('x'), 'thumb.png': Buffer.from('p') });
    expect((await readdir(dir)).sort()).toEqual(['meta.json', 'model.glb', 'thumb.png']);
    expect((await readdir(libraryDir())).filter((d) => d.startsWith('.'))).toEqual([]);
    await expect(installAsset('crate-01', meta('crate-01'), {})).rejects.toThrow(/already exists/);
  });

  it('listAssets skips temp folders and broken metas', async () => {
    await installAsset('ok-01', meta('ok-01'), {});
    const broken = path.join(libraryDir(), 'broken-01');
    await (await import('node:fs/promises')).mkdir(broken);
    await writeFile(path.join(broken, 'meta.json'), '{nope');
    const ids = (await listAssets()).map((m) => m.id).sort();
    expect(ids).toEqual(['box-01', 'ok-01', 'sky-kloofendal-01', 'sphere-01']);
  });
});

describe('searchLibrary', () => {
  beforeEach(async () => {
    await installAsset('duck-01', meta('duck-01', { name: 'Mallard', tags: ['duck', 'bird'] }), {});
    await installAsset('duck-pond-01', meta('duck-pond-01', { name: 'Duck pond', tags: ['pond', 'water'] }), {});
  });

  it('ranks an exact tag above a name word', async () => {
    const hits = await searchLibrary({ query: 'duck' });
    expect(hits.map((h) => h.id)).toEqual(['duck-01', 'duck-pond-01']);
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
  });

  it('filters by tags and kind; unknown query → []', async () => {
    expect((await searchLibrary({ query: '', tags: ['fixture'] })).map((h) => h.id).sort()).toEqual(['box-01', 'sky-kloofendal-01', 'sphere-01']);
    expect((await searchLibrary({ query: '', kind: 'hdri' })).map((h) => h.id)).toEqual(['sky-kloofendal-01']);
    expect(await searchLibrary({ query: 'zebra' })).toEqual([]);
  });

  it('asset_search over MCP returns hits with absolute thumb paths', async () => {
    await installAsset('lamp-01', meta('lamp-01', { tags: ['lamp'], thumb: 'thumb.png' }), { 'thumb.png': Buffer.from('p') });
    const mcp = await connect();
    try {
      const res = await mcp.call('asset_search', { query: 'lamp' });
      expect(res.isError).toBe(false);
      const { hits } = res.json();
      expect(hits[0]).toMatchObject({ id: 'lamp-01', ref: 'lib:lamp-01', thumb: path.join(libraryDir(), 'lamp-01', 'thumb.png') });
    } finally {
      await mcp.close();
    }
  });
});
