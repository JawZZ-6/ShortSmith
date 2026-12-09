import { readFile } from 'node:fs/promises';
import type { AssetMeta } from '../library/read.ts';
import { readAsset } from '../library/read.ts';
import { installAsset, nextAssetId } from '../library/write.ts';
import { withBakery, type CharacterParams } from './bakery.ts';

/** Clips every procedural character has. */
export const CHARACTER_CLIPS = ['Idle', 'Walk', 'Run', 'Jump', 'Wave', 'Talk', 'Point', 'Nod', 'Sniff', 'Eat', 'PickUp', 'Float', 'LookAround'] as const;

async function install(name: string, meta: Omit<AssetMeta, 'id'>, files: Record<string, Buffer>): Promise<AssetMeta> {
  for (let attempt = 0; ; attempt++) {
    const id = await nextAssetId(name);
    try {
      await installAsset(id, { ...meta, id } as AssetMeta, files);
      return { ...meta, id } as AssetMeta;
    } catch (err) {
      if (attempt >= 3 || !/already exists/.test((err as Error).message)) throw err;
    }
  }
}

function base(name: string, tags: string[], extra: Partial<AssetMeta>): Omit<AssetMeta, 'id'> {
  return {
    name,
    tags: [...new Set(['character', 'rigged', ...tags].map((t) => t.toLowerCase().trim()).filter(Boolean))],
    kind: 'object',
    source: 'procedural',
    license: 'CC0-1.0',
    up: 'Y',
    forward: '-Z',
    pivot: 'base',
    animations: [],
    createdAt: new Date().toISOString(),
    thumb: 'thumb.png',
    ...extra,
  };
}

/** Builds a procedural rigged character (Mixamo bone names, the CHARACTER_CLIPS) into the library. */
export async function importCharacter(input: CharacterParams & { name: string; tags: string[] }): Promise<AssetMeta> {
  const { name, tags, ...params } = input;
  return withBakery(async (b) => {
    const out = await b.character(params);
    const thumb = await b.thumbnail({ glb: out.glb });
    const meta = base(name, tags, {
      realSize: { height_m: out.stats.height_m },
      stats: out.stats,
      animations: out.animations,
      character: out.character,
    });
    const source = Buffer.from(`// Procedural character "${name}": ${JSON.stringify(params)}\n`, 'utf8');
    return install(name, meta, { 'model.glb': out.glb, 'thumb.png': thumb, 'source.js': source });
  });
}

/**
 * Copies clips from one rigged library asset onto another rig with Mixamo bone names (a procedural character, or a
 * Mixamo/Quaternius model the user imported), as a new library asset. Strides scale with the leg length.
 */
export async function retargetAsset(input: { sourceId: string; targetId: string; clips: string[]; name: string; tags?: string[] }): Promise<AssetMeta> {
  const src = await readAsset(input.sourceId);
  const dst = await readAsset(input.targetId);
  const missing = input.clips.filter((c) => !src.meta.animations.includes(c));
  if (missing.length) {
    throw new Error(`asset "${input.sourceId}" has no clip ${missing.map((m) => `"${m}"`).join(', ')} (has: ${src.meta.animations.join(', ') || 'none'})`);
  }
  const strides: Record<string, number> = {};
  for (const c of input.clips) {
    const s = src.meta.character?.clips[c]?.strideM;
    if (s) strides[c] = s;
  }
  return withBakery(async (b) => {
    const out = await b.retarget({ source: await readFile(src.modelPath), target: await readFile(dst.modelPath), clips: input.clips, strides });
    const thumb = await b.thumbnail({ glb: out.glb });
    const clips: Record<string, { durationSec: number; strideM?: number }> = { ...(dst.meta.character?.clips ?? {}) };
    for (const c of input.clips) {
      clips[c] = { durationSec: out.durations[c] ?? src.meta.character?.clips[c]?.durationSec ?? 0, ...(out.strides[c] ? { strideM: out.strides[c] } : {}) };
    }
    const meta = base(input.name, input.tags ?? dst.meta.tags, {
      source: dst.meta.source,
      license: dst.meta.license === src.meta.license ? dst.meta.license : `model: ${dst.meta.license}; motion: ${src.meta.license}`,
      realSize: { height_m: out.stats.height_m },
      stats: out.stats,
      animations: out.animations,
      character: { rig: 'mixamo', bones: dst.meta.character?.bones ?? [], clips },
      ...(dst.meta.sourceUrl ? { sourceUrl: dst.meta.sourceUrl } : {}),
    });
    return install(input.name, meta, { 'model.glb': out.glb, 'thumb.png': thumb });
  });
}
