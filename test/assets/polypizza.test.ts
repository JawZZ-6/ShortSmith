// @gpu — the download is imported in the bakery page (headless Chromium).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createPolyPizza, NO_KEY, storedLicence } from '../../src/assets/polypizza.ts';
import { FIXTURES, setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('polypizza');
});
afterEach(async () => {
  await ws.cleanup();
});

const GLB = readFileSync(path.join(FIXTURES, 'library', 'box-01', 'model.glb'));

const MODELS = {
  monkey: { ID: 'Abc123', Title: 'Monkey', Creator: { Username: 'Quaternius', PURL: 'https://poly.pizza/u/Quaternius' }, Licence: 'CC0 1.0', TriangleCount: 2400, Animated: true, Tags: ['animal', 'monkey'], Download: 'https://static.poly.pizza/Abc123.glb', Thumbnail: 'https://static.poly.pizza/Abc123.webp' },
  statue: { ID: 'Stat9', Title: 'Monkey Statue', Creator: { Username: 'someone' }, Licence: 'CC-BY 4.0', TriangleCount: 90000, Animated: false, Download: 'https://static.poly.pizza/Stat9.glb' },
  crate: { ID: 'Crt1', Title: 'Crate', Creator: { Username: 'Kenney' }, Licence: 'CC-BY 4.0', TriangleCount: 12, Animated: false, Download: 'https://static.poly.pizza/Crt1.glb' },
};

function fakeFetch(log: { url: string; key?: string }[]) {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const key = (init?.headers as Record<string, string> | undefined)?.['x-auth-token'];
    log.push({ url: u, key });
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/search/')) return json({ cursor: null, results: [MODELS.monkey, MODELS.statue] });
    if (u.endsWith('/model/Abc123')) return json(MODELS.monkey);
    if (u.endsWith('/model/Crt1')) return json(MODELS.crate);
    if (u.startsWith('https://static.poly.pizza/')) return new Response(GLB, { status: 200 });
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
}

describe('Poly Pizza client', () => {
  it('needs a free key and says exactly how to get one', async () => {
    const pp = createPolyPizza({ fetch: fakeFetch([]), key: '' });
    const prev = process.env.POLYPIZZA_API_KEY;
    delete process.env.POLYPIZZA_API_KEY;
    try {
      await expect(pp.search('monkey')).rejects.toThrow(NO_KEY);
    } finally {
      if (prev !== undefined) process.env.POLYPIZZA_API_KEY = prev;
    }
    expect(NO_KEY).toMatch(/poly\.pizza\/settings\/api/);
  });

  it('searches with the key, keeps only animated, light models when asked, and maps licences', async () => {
    const log: { url: string; key?: string }[] = [];
    const pp = createPolyPizza({ fetch: fakeFetch(log), key: 'k-123' });
    const all = await pp.search('monkey');
    expect(all.map((h) => h.polypizzaId)).toEqual(['Abc123', 'Stat9']);
    expect(all[0]).toMatchObject({ title: 'Monkey', creator: 'Quaternius', licence: 'CC0', animated: true, triangles: 2400, pageUrl: 'https://poly.pizza/m/Abc123' });
    expect(all[1].licence).toBe('CC-BY 4.0');
    const moving = await pp.search('monkey', { animated: true, maxTriangles: 50_000 });
    expect(moving.map((h) => h.polypizzaId)).toEqual(['Abc123']);
    expect(log[1].url).toContain('animated=true');
    expect(log[1].url).toContain('tricount=0-50000');
    expect(log.every((l) => l.key === 'k-123')).toBe(true);
  });

  it('stores CC0 as CC0-1.0 and CC-BY with the credit line', () => {
    expect(storedLicence({ polypizzaId: 'a', title: 'Monkey', creator: 'Quaternius', licence: 'CC0', animated: true, pageUrl: 'https://poly.pizza/m/a' })).toBe('CC0-1.0');
    expect(storedLicence({ polypizzaId: 'b', title: 'Crate', creator: 'Kenney', licence: 'CC-BY 4.0', animated: false, pageUrl: 'https://poly.pizza/m/b' })).toBe(
      'CC-BY-4.0: "Crate" by Kenney (https://poly.pizza/m/b)',
    );
  });

  it('downloads a model into the library once, then reuses it (bakery)', async () => {
    const log: { url: string; key?: string }[] = [];
    const pp = createPolyPizza({ fetch: fakeFetch(log), key: 'k' });
    const first = await pp.fetchModel('Crt1', { heightM: 0.5 });
    expect(first.reused).toBe(false);
    expect(first.meta.source).toBe('polypizza');
    expect(first.meta.sourceUrl).toBe('https://poly.pizza/m/Crt1');
    expect(first.meta.license).toContain('by Kenney');
    expect(first.meta.stats!.height_m).toBeCloseTo(0.5, 2);
    // The CDN download carries no key.
    expect(log.find((l) => l.url.startsWith('https://static.poly.pizza/'))!.key).toBeUndefined();
    const again = await pp.fetchModel('Crt1');
    expect(again.reused).toBe(true);
    expect(again.meta.id).toBe(first.meta.id);
    await expect(pp.fetchModel('../etc')).rejects.toThrow(/not a Poly Pizza id/);
  }, 60_000);
});
