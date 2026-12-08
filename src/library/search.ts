import path from 'node:path';
import { libraryDir } from '../config.ts';
import type { AssetMeta } from './read.ts';
import { listAssets } from './write.ts';

export interface SearchQuery {
  query: string;
  tags?: string[];
  kind?: AssetMeta['kind'];
}

export interface SearchHit {
  id: string;
  ref: string;
  name: string;
  kind: AssetMeta['kind'];
  source: AssetMeta['source'];
  license: string;
  tags: string[];
  score: number;
  thumb?: string;
  stats?: AssetMeta['stats'];
}

const tokens = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Scores one asset: per query token, exact tag 3, exact name word 2, substring of name or a tag 1. */
export function scoreAsset(meta: AssetMeta, queryTokens: string[]): number {
  const tags = meta.tags.map((t) => t.toLowerCase());
  const nameWords = tokens(meta.name).concat(tokens(meta.id));
  let score = 0;
  for (const q of queryTokens) {
    if (tags.includes(q)) score += 3;
    else if (nameWords.includes(q)) score += 2;
    else if (meta.name.toLowerCase().includes(q) || tags.some((t) => t.includes(q))) score += 1;
  }
  return score;
}

/** Tag/name search over the shared library (spec §6.3: semantic search is a later improvement). */
export async function searchLibrary(q: SearchQuery): Promise<SearchHit[]> {
  const qt = tokens(q.query ?? '');
  const want = (q.tags ?? []).map((t) => t.toLowerCase());
  const hits: SearchHit[] = [];
  for (const meta of await listAssets()) {
    if (q.kind && meta.kind !== q.kind) continue;
    const tags = meta.tags.map((t) => t.toLowerCase());
    if (!want.every((t) => tags.includes(t))) continue;
    const score = qt.length ? scoreAsset(meta, qt) : 1;
    if (score <= 0) continue;
    hits.push({
      id: meta.id,
      ref: `lib:${meta.id}`,
      name: meta.name,
      kind: meta.kind,
      source: meta.source,
      license: meta.license,
      tags: meta.tags,
      score,
      ...(meta.thumb ? { thumb: path.join(libraryDir(), meta.id, meta.thumb) } : {}),
      ...(meta.stats ? { stats: meta.stats } : {}),
    });
  }
  hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return hits.slice(0, 20);
}
