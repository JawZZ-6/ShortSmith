import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { libraryDir } from '../../src/config.ts';
import { createPolyHaven, USER_AGENT } from '../../src/assets/polyhaven.ts';
import { readProjectAssets } from '../../src/assets/project-assets.ts';
import { approveStep, markDraft } from '../../src/project/state.ts';
import { FIXTURES, setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('polyhaven');
});
afterEach(async () => {
  await ws.cleanup();
});

const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');

/** A tiny solid-colour PNG. */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Splits the fixture box GLB into a .gltf + .bin + a texture, like Poly Haven serves models. */
function gltfFixture() {
  const glb = readFileSync(path.join(FIXTURES, 'library', 'box-01', 'model.glb'));
  const jsonLen = glb.readUInt32LE(12);
  const gltf = JSON.parse(glb.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen;
  const bin = glb.subarray(binStart + 8, binStart + 8 + glb.readUInt32LE(binStart));
  gltf.buffers = [{ uri: 'duck.bin', byteLength: bin.length }];
  gltf.images = [{ uri: 'textures/duck_diff_1k.png' }];
  gltf.textures = [{ source: 0 }];
  gltf.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
  return { gltf: Buffer.from(JSON.stringify(gltf)), bin: Buffer.from(bin), tex: png(8, 8, [250, 200, 40]) };
}

interface Route {
  status?: number;
  body: Buffer | object;
}

function mockFetch(routes: Record<string, Route>) {
  const calls: { url: string; ua?: string }[] = [];
  const fetchMock = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, ua: (init?.headers as Record<string, string> | undefined)?.['user-agent'] });
    const r = routes[u];
    if (!r) return new Response('not found', { status: 404 });
    const body = Buffer.isBuffer(r.body) ? new Uint8Array(r.body) : JSON.stringify(r.body);
    return new Response(body, { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetchMock, calls };
}

function duckRoutes(opts: { badMd5?: boolean } = {}) {
  const f = gltfFixture();
  const dl = 'https://dl.polyhaven.org/file/ph-assets/Models';
  const files = {
    gltf: {
      '2k': {
        gltf: {
          url: `${dl}/gltf/2k/rubber_duck_toy/rubber_duck_toy_2k.gltf`,
          md5: md5(f.gltf),
          size: f.gltf.length,
          include: {
            'duck.bin': { url: `${dl}/gltf/4k/rubber_duck_toy/rubber_duck_toy.bin`, md5: opts.badMd5 ? '0'.repeat(32) : md5(f.bin), size: f.bin.length },
            'textures/duck_diff_1k.png': { url: `${dl}/jpg/2k/rubber_duck_toy/rubber_duck_toy_diff_2k.png`, md5: md5(f.tex), size: f.tex.length },
          },
        },
      },
    },
  };
  return {
    'https://api.polyhaven.com/info/rubber_duck_toy': { body: { name: 'Rubber Duck Toy', type: 2, tags: ['duck', 'toy'], categories: ['props'] } },
    'https://api.polyhaven.com/files/rubber_duck_toy': { body: files },
    [files.gltf['2k'].gltf.url]: { body: f.gltf },
    [files.gltf['2k'].gltf.include['duck.bin'].url]: { body: f.bin },
    [files.gltf['2k'].gltf.include['textures/duck_diff_1k.png'].url]: { body: f.tex },
  } as Record<string, Route>;
}

const userIds = async () => (await readdir(libraryDir())).filter((d) => !['box-01', 'sphere-01', 'sky-kloofendal-01'].includes(d));

describe('Poly Haven client', () => {
  it('search sends the User-Agent and the lowercased query, then reads /info for each hit', async () => {
    const { fetchMock, calls } = mockFetch({
      'https://api.polyhaven.com/search?q=rubber%20duck&t=models&limit=8': { body: { results: [{ slug: 'rubber_duck_toy', score: 0.9 }] } },
      'https://api.polyhaven.com/info/rubber_duck_toy': {
        body: { name: 'Rubber Duck Toy', type: 2, tags: ['duck'], categories: ['props'], thumbnail_url: 'https://cdn/x.webp' },
      },
    });
    const hits = await createPolyHaven({ fetch: fetchMock }).search('  Rubber Duck ');
    expect(hits).toEqual([
      { polyhavenId: 'rubber_duck_toy', name: 'Rubber Duck Toy', type: 'model', tags: ['duck', 'props'], thumbnailUrl: 'https://cdn/x.webp', pageUrl: 'https://polyhaven.com/a/rubber_duck_toy' },
    ]);
    expect(calls.every((c) => c.ua === USER_AGENT)).toBe(true);
  });

  it('search falls back to keyword matching over /assets when /search is unavailable', async () => {
    const { fetchMock } = mockFetch({
      'https://api.polyhaven.com/search?q=duck&t=models&limit=8': { status: 503, body: {} },
      'https://api.polyhaven.com/assets?type=models': {
        body: { rubber_duck_toy: { name: 'Rubber Duck Toy', type: 2, tags: ['duck'] }, wooden_chair: { name: 'Chair', type: 2, tags: ['chair'] } },
      },
    });
    const hits = await createPolyHaven({ fetch: fetchMock }).search('duck');
    expect(hits.map((h) => h.polyhavenId)).toEqual(['rubber_duck_toy']);
  });

  it('imports a model: gltf + include files at their relative paths, normalized, CC0, tagged', async () => {
    const { fetchMock } = mockFetch(duckRoutes());
    const { meta, reused } = await createPolyHaven({ fetch: fetchMock }).fetchAsset('rubber_duck_toy');
    expect(reused).toBe(false);
    expect(meta).toMatchObject({
      id: 'rubber-duck-toy-01',
      kind: 'object',
      source: 'polyhaven',
      license: 'CC0-1.0',
      sourceUrl: 'https://polyhaven.com/a/rubber_duck_toy',
    });
    expect(meta.tags).toEqual(['duck', 'toy', 'props', 'polyhaven']);
    expect(meta.stats?.height_m).toBeCloseTo(1, 2);
    const files = (await readdir(path.join(libraryDir(), meta.id))).sort();
    expect(files).toEqual(['meta.json', 'model.glb', 'thumb.png']);
  });

  it('imports an HDRI as scene.hdr', async () => {
    const hdr = readFileSync(path.join(FIXTURES, 'library', 'sky-kloofendal-01', 'scene.hdr'));
    const url = 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/meadow_2k.hdr';
    const { fetchMock } = mockFetch({
      'https://api.polyhaven.com/info/meadow': { body: { name: 'Meadow', type: 0, tags: ['grass'], categories: ['outdoor'] } },
      'https://api.polyhaven.com/files/meadow': { body: { hdri: { '2k': { hdr: { url, md5: md5(hdr), size: hdr.length } } } } },
      [url]: { body: hdr },
    });
    const { meta } = await createPolyHaven({ fetch: fetchMock }).fetchAsset('meadow');
    expect(meta).toMatchObject({ id: 'meadow-01', kind: 'hdri' });
    expect((await readdir(path.join(libraryDir(), meta.id))).sort()).toEqual(['meta.json', 'scene.hdr', 'thumb.png']);
  });

  it('a corrupt download (md5 mismatch) names the file and leaves no library entry', async () => {
    const { fetchMock } = mockFetch(duckRoutes({ badMd5: true }));
    await expect(createPolyHaven({ fetch: fetchMock }).fetchAsset('rubber_duck_toy')).rejects.toThrow(/duck\.bin.*md5/);
    expect(await userIds()).toEqual([]);
  });

  it('fetching the same asset again reuses the library copy and downloads nothing', async () => {
    const first = mockFetch(duckRoutes());
    await createPolyHaven({ fetch: first.fetchMock }).fetchAsset('rubber_duck_toy');
    const second = mockFetch(duckRoutes());
    const again = await createPolyHaven({ fetch: second.fetchMock }).fetchAsset('rubber_duck_toy');
    expect(again.reused).toBe(true);
    expect(again.meta.id).toBe('rubber-duck-toy-01');
    expect(second.calls).toEqual([]);
  });

  it('refuses textures', async () => {
    const { fetchMock } = mockFetch({
      'https://api.polyhaven.com/info/bricks': { body: { name: 'Bricks', type: 1 } },
      'https://api.polyhaven.com/files/bricks': { body: {} },
    });
    await expect(createPolyHaven({ fetch: fetchMock }).fetchAsset('bricks')).rejects.toThrow(/texture/);
  });
});

describe('asset_fetch_polyhaven tool', () => {
  it('with an already-imported id: adds it to the video as downloaded without any request', async () => {
    const seed = mockFetch(duckRoutes());
    await createPolyHaven({ fetch: seed.fetchMock }).fetchAsset('rubber_duck_toy');
    const mcp = await connect();
    try {
      const { id } = (await mcp.call('project_create', { name: 'ph' })).json();
      for (const s of ['script', 'narration', 'storyboard']) {
        await markDraft(id, s as never, 'h');
        await approveStep(id, s as never);
      }
      const res = await mcp.call('asset_fetch_polyhaven', { id, polyhavenId: 'rubber_duck_toy' });
      expect(res.isError, res.text).toBe(false);
      expect(res.json()).toMatchObject({ assetId: 'rubber-duck-toy-01', ref: 'lib:rubber-duck-toy-01', reused: true });
      expect((await readProjectAssets(id)).used).toEqual([{ assetId: 'rubber-duck-toy-01', origin: 'downloaded', usd: 0 }]);
      const meta = JSON.parse(await readFile(path.join(libraryDir(), 'rubber-duck-toy-01', 'meta.json'), 'utf8'));
      expect(meta.source).toBe('polyhaven');
      const bad = await mcp.call('asset_fetch_polyhaven', { id });
      expect(bad.isError).toBe(true);
      expect(bad.text).toMatch(/polyhavenId or query/);
    } finally {
      await mcp.close();
    }
  });
});

// @live: real Poly Haven requests (free, CC0). Run with SHORTSMITH_LIVE=1.
describe.skipIf(process.env.SHORTSMITH_LIVE !== '1')('@live Poly Haven', () => {
  it('fetches a real model and HDRI at 1k', { timeout: 300_000 }, async () => {
    const ph = createPolyHaven();
    const hits = await ph.search('rubber duck', 'models');
    expect(hits.some((h) => h.polyhavenId === 'rubber_duck_toy')).toBe(true);
    const duck = await ph.fetchAsset('rubber_duck_toy', '1k');
    expect(duck.meta.stats!.height_m).toBeGreaterThan(0.03);
    expect(duck.meta.stats!.height_m).toBeLessThan(0.5);
    const sky = await ph.fetchAsset('kloofendal_48d_partly_cloudy_puresky', '1k');
    expect(sky.meta.kind).toBe('hdri');
  });
});
