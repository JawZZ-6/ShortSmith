import { withBakery, type Bakery } from '../assets/bakery.ts';
import { gpuTier } from '../gpu-tier.ts';
import type { AssetMeta } from '../library/read.ts';
import { installAsset, listAssets, nextAssetId } from '../library/write.ts';
import { withLock } from '../project/lock.ts';
import { Engine4tParams } from './engine-4t.ts';
import { kitHash, kitMechanism, type KitType } from './registry.ts';

/**
 * Kit machines in the library (design 2026-12-10 §1): cached per computer by type and parameter hash, so a video
 * refers to a machine by what it is, and each PC builds its own copy on first use.
 */

/** The library asset for this type and parameter hash, preferring a detailed (Blender) build. */
export async function findKitAsset(type: KitType, hash: string): Promise<AssetMeta | null> {
  const hits = (await listAssets()).filter((m) => m.kit?.type === type && m.kit.hash === hash);
  return hits.find((m) => m.kit!.quality === 'detailed') ?? hits[0] ?? null;
}

function kitName(type: KitType, params: Record<string, unknown>): string {
  switch (type) {
    case 'engine-4t-single': {
      const p = Engine4tParams.parse(params);
      const cc = Math.round((Math.PI / 4) * (p.boreMm / 10) ** 2 * (p.strokeMm / 10));
      return `Four-stroke single ${cc} cc`;
    }
  }
}

/** Builds the three.js (draft) version and installs it: model.glb, mechanism.json and thumb.png. */
export async function buildKitAsset(type: KitType, params: unknown, opts: { bakery?: Bakery } = {}): Promise<AssetMeta> {
  const def = kitMechanism(type, params);
  const hash = kitHash(type, params);
  const run = async (b: Bakery) => {
    const built = await b.kit({ def, detail: gpuTier() === 'high' ? 'high' : 'low' });
    const thumb = await b.thumbnail({ glb: built.glb });
    const name = kitName(type, def.params);
    const id = await nextAssetId(name);
    const meta: AssetMeta = {
      id,
      name,
      tags: ['kit', type, 'engine', 'motorbike', 'machine'],
      kind: 'object',
      source: 'procedural',
      license: 'CC0-1.0',
      realSize: { height_m: built.stats.height_m },
      up: 'Y',
      forward: '-Z',
      pivot: 'crank-axis',
      animations: [],
      createdAt: new Date().toISOString(),
      look: 'engineered',
      kit: { type, hash, params: def.params, quality: 'draft' },
      thumb: 'thumb.png',
      stats: built.stats,
    };
    await installAsset(id, meta, { 'model.glb': built.glb, 'thumb.png': thumb, 'mechanism.json': Buffer.from(JSON.stringify(def, null, 1), 'utf8') });
    return meta;
  };
  return opts.bakery ? run(opts.bakery) : withBakery(run);
}

/** The library's build of this machine, building it first if this computer has none. */
export async function ensureKitAsset(type: KitType, params: unknown): Promise<AssetMeta> {
  const hash = kitHash(type, params);
  return withLock(`kit:${type}:${hash}`, async () => (await findKitAsset(type, hash)) ?? buildKitAsset(type, params));
}
