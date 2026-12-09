import type { AssetMeta } from '../library/read.ts';
import { listAssets } from '../library/write.ts';
import { importModel } from './importer.ts';

/**
 * Poly Pizza API v1 (api.poly.pizza, checked 2026-12-09): thousands of free low-poly models by artists such as Quaternius
 * and Kenney, CC0 or CC-BY 4.0, many rigged and animated. Every request needs a free API key in X-Auth-Token
 * (poly.pizza/settings/api; free for hobby use). GET /search/{query}?limit&animated&tricount returns { cursor, results };
 * GET /model/{id} returns one model. A model has ID, Title, Creator { Username, PURL }, Thumbnail, Download (a .glb on the
 * CDN, no key needed), Licence, Tags, TriangleCount and Animated.
 */
export const POLYPIZZA_API = 'https://api.poly.pizza/v1';
const USER_AGENT = 'shortsmith/0.1 (three.js Shorts maker; asset import)';

export const NO_KEY =
  'POLYPIZZA_API_KEY is not set. Poly Pizza is free, but needs a free API key: sign up at poly.pizza, open ' +
  'poly.pizza/settings/api, then in PowerShell run [Environment]::SetEnvironmentVariable("POLYPIZZA_API_KEY", "<key>", "User"), ' +
  'run scripts\\install-codex.ps1 again and restart Codex. Until then, use the library, Poly Haven or the character builder.';

interface RawModel {
  ID?: string;
  Title?: string;
  Description?: string;
  Creator?: { Username?: string; PURL?: string };
  Thumbnail?: string;
  Download?: string;
  Licence?: string;
  License?: string;
  Tags?: string[];
  TriangleCount?: number;
  'Tri Count'?: number;
  Animated?: boolean;
}

export interface PizzaHit {
  polypizzaId: string;
  title: string;
  creator: string;
  licence: 'CC0' | 'CC-BY 4.0' | string;
  triangles?: number;
  animated: boolean;
  thumbnailUrl?: string;
  pageUrl: string;
}

export const pizzaPage = (id: string) => `https://poly.pizza/m/${id}`;

function licenceOf(m: RawModel): string {
  const raw = (m.Licence ?? m.License ?? '').trim();
  if (/cc0|public domain/i.test(raw)) return 'CC0';
  if (/cc[- ]?by/i.test(raw)) return 'CC-BY 4.0';
  return raw || 'unknown';
}

function toHit(m: RawModel): PizzaHit {
  const tris = m.TriangleCount ?? m['Tri Count'];
  return {
    polypizzaId: String(m.ID ?? ''),
    title: m.Title ?? String(m.ID ?? ''),
    creator: m.Creator?.Username ?? 'unknown',
    licence: licenceOf(m),
    ...(typeof tris === 'number' ? { triangles: tris } : {}),
    animated: !!m.Animated,
    ...(m.Thumbnail ? { thumbnailUrl: m.Thumbnail } : {}),
    pageUrl: pizzaPage(String(m.ID ?? '')),
  };
}

/** The licence string stored in meta.json; for CC-BY it is the credit line the video description must carry. */
export function storedLicence(hit: PizzaHit): string {
  if (hit.licence === 'CC0') return 'CC0-1.0';
  if (hit.licence === 'CC-BY 4.0') return `CC-BY-4.0: "${hit.title}" by ${hit.creator} (${hit.pageUrl})`;
  return `${hit.licence}: "${hit.title}" by ${hit.creator} (${hit.pageUrl})`;
}

export interface PolyPizzaDeps {
  fetch?: typeof fetch;
  key?: string;
}

export function createPolyPizza(deps: PolyPizzaDeps = {}) {
  const doFetch = deps.fetch ?? fetch;
  const key = () => {
    const k = (deps.key ?? process.env.POLYPIZZA_API_KEY ?? '').trim();
    if (!k) throw new Error(NO_KEY);
    return k;
  };

  async function api<T>(path: string): Promise<T> {
    const headers = { 'x-auth-token': key(), 'user-agent': USER_AGENT, accept: 'application/json' };
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(POLYPIZZA_API + path, { headers, signal: AbortSignal.timeout(30_000) });
      } catch (err) {
        throw new Error(`Could not reach Poly Pizza (${(err as Error).message})`);
      }
      if (res.status === 429 && attempt < 3) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      if (res.status === 401 || res.status === 403) throw new Error(`Poly Pizza rejected the API key (${res.status}). Check POLYPIZZA_API_KEY at poly.pizza/settings/api.`);
      if (res.status === 404) throw new Error(`Poly Pizza has no "${path}" (404)`);
      if (!res.ok) throw new Error(`Poly Pizza request ${path} failed (${res.status})`);
      return (await res.json()) as T;
    }
  }

  return {
    /** Candidates for a query, best first (nothing downloaded). `animated` keeps only rigged, animated models. */
    async search(query: string, opts: { animated?: boolean; maxTriangles?: number; limit?: number } = {}): Promise<PizzaHit[]> {
      const q = query.trim().slice(0, 100);
      if (!q) throw new Error('Give a search query');
      const params = new URLSearchParams({ limit: String(Math.min(30, opts.limit ?? 12)) });
      if (opts.animated) params.set('animated', 'true');
      if (opts.maxTriangles) params.set('tricount', `0-${Math.round(opts.maxTriangles)}`);
      const body = await api<{ results?: RawModel[] }>(`/search/${encodeURIComponent(q)}?${params}`);
      let hits = (body.results ?? []).map(toHit).filter((h) => h.polypizzaId);
      // Filter here too, in case the API ignores a parameter.
      if (opts.animated) hits = hits.filter((h) => h.animated);
      if (opts.maxTriangles) hits = hits.filter((h) => h.triangles === undefined || h.triangles <= opts.maxTriangles!);
      return hits;
    },

    /** Downloads and imports one model, or returns the library copy when it was fetched before. */
    async fetchModel(polypizzaId: string, opts: { heightM?: number; rotateY?: number } = {}): Promise<{ meta: AssetMeta; hit: PizzaHit; reused: boolean }> {
      if (!/^[A-Za-z0-9_-]+$/.test(polypizzaId)) throw new Error(`"${polypizzaId}" is not a Poly Pizza id`);
      const existing = (await listAssets()).find((m) => m.source === 'polypizza' && m.sourceUrl === pizzaPage(polypizzaId));
      const raw = await api<RawModel>(`/model/${encodeURIComponent(polypizzaId)}`);
      const hit = toHit({ ...raw, ID: raw.ID ?? polypizzaId });
      if (existing) return { meta: existing, hit, reused: true };
      if (!raw.Download) throw new Error(`Poly Pizza lists no download for "${polypizzaId}"`);
      if (!/^https:\/\//.test(raw.Download)) throw new Error(`Poly Pizza's download link for "${polypizzaId}" is not https`);
      let res: Response;
      try {
        res = await doFetch(raw.Download, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(120_000) });
      } catch (err) {
        throw new Error(`Downloading "${hit.title}" from Poly Pizza failed (${(err as Error).message})`);
      }
      if (!res.ok) throw new Error(`Downloading "${hit.title}" from Poly Pizza failed (${res.status})`);
      const glb = Buffer.from(await res.arrayBuffer());
      if (glb.length < 20 || glb.readUInt32LE(0) !== 0x46546c67) throw new Error(`Poly Pizza's file for "${hit.title}" is not a .glb`);
      const tags = [...new Set([...(raw.Tags ?? []), 'polypizza', ...(hit.animated ? ['animated', 'rigged'] : [])])];
      const meta = await importModel({
        name: hit.title,
        tags,
        source: 'polypizza',
        license: storedLicence(hit),
        sourceUrl: hit.pageUrl,
        main: 'model.glb',
        files: { 'model.glb': glb },
        targetHeight: opts.heightM,
        rotateY: opts.rotateY,
      });
      return { meta, hit, reused: false };
    },
  };
}
