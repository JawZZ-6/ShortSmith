import { createHash } from 'node:crypto';
import type { AssetMeta } from '../library/read.ts';
import { listAssets } from '../library/write.ts';
import { importHdri, importModel } from './importer.ts';

/**
 * Poly Haven public API v1 (api.polyhaven.com, checked 2026-12-08): keyless, CC0 assets; the ToS asks for a unique
 * User-Agent naming the software. /search?q=&t= ranks slugs, /info/{id} has name/type/tags (type 0 HDRI, 1 texture,
 * 2 model), /files/{id} has hdri.<res>.hdr and gltf.<res>.gltf { url, md5, size, include }.
 */
export const POLYHAVEN_API = 'https://api.polyhaven.com';
export const USER_AGENT = 'shortsmith/0.1 (three.js Shorts maker; asset import)';

export type PolyType = 'models' | 'hdris';
export type Resolution = '1k' | '2k';

export interface PolyHit {
  polyhavenId: string;
  name: string;
  type: 'model' | 'hdri' | 'texture';
  tags: string[];
  thumbnailUrl?: string;
  pageUrl: string;
}

interface Info {
  name: string;
  type: number;
  tags?: string[];
  categories?: string[];
  thumbnail_url?: string;
}
interface FileRef {
  url: string;
  md5?: string;
  size?: number;
  include?: Record<string, FileRef>;
}

const TYPE_NAME: Record<number, PolyHit['type']> = { 0: 'hdri', 1: 'texture', 2: 'model' };
const pageUrl = (id: string) => `https://polyhaven.com/a/${id}`;

export interface PolyHavenDeps {
  fetch?: typeof fetch;
}

export function createPolyHaven(deps: PolyHavenDeps = {}) {
  const doFetch = deps.fetch ?? fetch;

  async function get(url: string): Promise<Response> {
    let res: Response;
    try {
      res = await doFetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/json' } });
    } catch (err) {
      throw new Error(`Could not reach Poly Haven (${(err as Error).message})`);
    }
    return res;
  }

  async function json<T>(path: string): Promise<T> {
    const res = await get(POLYHAVEN_API + path);
    if (res.status === 404) throw new Error(`Poly Haven has no "${path}" (404)`);
    if (!res.ok) throw new Error(`Poly Haven request ${path} failed (${res.status})`);
    return (await res.json()) as T;
  }

  async function download(name: string, ref: FileRef): Promise<Buffer> {
    const res = await get(ref.url);
    if (!res.ok) throw new Error(`Downloading ${name} from Poly Haven failed (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (ref.size !== undefined && buf.length !== ref.size) {
      throw new Error(`Downloading ${name} from Poly Haven was incomplete (${buf.length} of ${ref.size} bytes)`);
    }
    if (ref.md5 && createHash('md5').update(buf).digest('hex') !== ref.md5) {
      throw new Error(`Downloaded ${name} from Poly Haven is corrupt (md5 mismatch)`);
    }
    return buf;
  }

  const toHit = (id: string, info: Info): PolyHit => ({
    polyhavenId: id,
    name: info.name,
    type: TYPE_NAME[info.type] ?? 'texture',
    tags: [...new Set([...(info.tags ?? []), ...(info.categories ?? [])])],
    ...(info.thumbnail_url ? { thumbnailUrl: info.thumbnail_url } : {}),
    pageUrl: pageUrl(id),
  });

  async function keywordSearch(query: string, type: PolyType, limit: number): Promise<PolyHit[]> {
    const all = await json<Record<string, Info>>(`/assets?type=${type}`);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored = Object.entries(all)
      .map(([id, info]) => {
        const hay = [id, info.name, ...(info.tags ?? []), ...(info.categories ?? [])].join(' ').toLowerCase();
        return { id, info, score: words.filter((w) => hay.includes(w)).length };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return scored.slice(0, limit).map((x) => toHit(x.id, x.info));
  }

  return {
    /** Ranked candidates for a query (no download). */
    async search(query: string, type: PolyType = 'models', limit = 8): Promise<PolyHit[]> {
      const q = query.trim().toLowerCase().slice(0, 100);
      if (!q) throw new Error('Give a search query');
      const res = await get(`${POLYHAVEN_API}/search?q=${encodeURIComponent(q)}&t=${type}&limit=${limit}`);
      if (res.status === 503 || res.status === 404 || res.status === 429) return keywordSearch(q, type, limit);
      if (!res.ok) throw new Error(`Poly Haven search failed (${res.status})`);
      const body = (await res.json()) as { results?: { slug: string }[] };
      const hits: PolyHit[] = [];
      for (const r of (body.results ?? []).slice(0, limit)) hits.push(toHit(r.slug, await json<Info>(`/info/${encodeURIComponent(r.slug)}`)));
      return hits;
    },

    /** Downloads and imports one asset, or returns the library copy when it was fetched before. */
    async fetchAsset(polyhavenId: string, resolution: Resolution = '2k'): Promise<{ meta: AssetMeta; reused: boolean }> {
      if (!/^[a-z0-9_-]+$/i.test(polyhavenId)) throw new Error(`"${polyhavenId}" is not a Poly Haven id`);
      const existing = (await listAssets()).find((m) => m.source === 'polyhaven' && m.sourceUrl === pageUrl(polyhavenId));
      if (existing) return { meta: existing, reused: true };

      const info = await json<Info>(`/info/${polyhavenId}`);
      const files = await json<Record<string, Record<string, Record<string, FileRef>>>>(`/files/${polyhavenId}`);
      const tags = [...new Set([...(info.tags ?? []), ...(info.categories ?? []), 'polyhaven'])];
      const common = { name: info.name, tags, source: 'polyhaven' as const, license: 'CC0-1.0', sourceUrl: pageUrl(polyhavenId) };
      const pick = <T>(byRes: Record<string, T> | undefined): T | undefined => byRes?.[resolution] ?? byRes?.['1k'] ?? byRes?.['2k'];

      if (info.type === 0) {
        const ref = pick(files.hdri)?.hdr;
        if (!ref) throw new Error(`Poly Haven lists no .hdr file for "${polyhavenId}"`);
        const hdr = await download(`${polyhavenId}.hdr`, ref);
        return { meta: await importHdri({ ...common, hdr }), reused: false };
      }
      if (info.type === 2) {
        const ref = pick(files.gltf)?.gltf;
        if (!ref) throw new Error(`Poly Haven lists no glTF file for "${polyhavenId}"`);
        const main = `${polyhavenId}.gltf`;
        const downloaded: Record<string, Buffer> = { [main]: await download(main, ref) };
        for (const [rel, inc] of Object.entries(ref.include ?? {})) {
          if (rel.includes('..') || rel.startsWith('/')) throw new Error(`Poly Haven file "${rel}" has an unsafe path`);
          downloaded[rel] = await download(rel, inc);
        }
        return { meta: await importModel({ ...common, main, files: downloaded }), reused: false };
      }
      throw new Error(`"${polyhavenId}" is a Poly Haven texture; v1 imports only models and HDRIs`);
    },
  };
}
