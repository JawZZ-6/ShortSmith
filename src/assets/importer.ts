import type { AssetMeta } from '../library/read.ts';
import { installAsset, nextAssetId } from '../library/write.ts';
import { withBakery, type Bakery } from './bakery.ts';

export const MESHY_LICENSE = 'Meshy output: owned by you on a paid Meshy plan (CC BY 4.0 on the free plan)';

interface CommonInput {
  name: string;
  tags: string[];
  source: AssetMeta['source'];
  license: string;
  sourceUrl?: string;
  generationPrompt?: string;
}

async function install(id: string, base: Omit<AssetMeta, 'id'>, files: Record<string, Buffer>): Promise<AssetMeta> {
  // nextAssetId + install can race with another import of the same name: retry with the next free id.
  for (let attempt = 0; ; attempt++) {
    const meta = { ...base, id } as AssetMeta;
    try {
      await installAsset(id, meta, files);
      return meta;
    } catch (err) {
      if (attempt >= 3 || !/already exists/.test((err as Error).message)) throw err;
      id = await nextAssetId(base.name);
    }
  }
}

function baseMeta(input: CommonInput, kind: AssetMeta['kind'], extra: Partial<AssetMeta>): Omit<AssetMeta, 'id'> {
  return {
    name: input.name,
    tags: [...new Set(input.tags.map((t) => t.toLowerCase().trim()).filter(Boolean))],
    kind,
    source: input.source,
    license: input.license,
    up: 'Y',
    forward: '-Z',
    pivot: 'base',
    animations: [],
    createdAt: new Date().toISOString(),
    thumb: 'thumb.png',
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
    ...(input.generationPrompt ? { generationPrompt: input.generationPrompt } : {}),
    ...extra,
  };
}

/** Normalizes a glTF/GLB (pivot at base, metres, textures ≤ 2K), renders its thumbnail and installs it in the library. */
export async function importModel(
  input: CommonInput & {
    main: string;
    files: Record<string, Buffer>;
    targetHeight?: number;
    rotateY?: number;
    kind?: 'object' | 'procedural';
    extraFiles?: Record<string, Buffer>;
  },
  bakery?: Bakery,
): Promise<AssetMeta> {
  const run = async (b: Bakery) => {
    const norm = await b.normalize({ main: input.main, files: input.files, targetHeight: input.targetHeight, rotateY: input.rotateY });
    const thumb = await b.thumbnail({ glb: norm.glb });
    const meta = baseMeta(input, input.kind ?? 'object', {
      realSize: { height_m: norm.stats.height_m },
      animations: norm.animations.filter(Boolean),
      stats: norm.stats,
    });
    return install(await nextAssetId(input.name), meta, { 'model.glb': norm.glb, 'thumb.png': thumb, ...(input.extraFiles ?? {}) });
  };
  return bakery ? run(bakery) : withBakery(run);
}

export async function importHdri(input: CommonInput & { hdr: Buffer }, bakery?: Bakery): Promise<AssetMeta> {
  const sig = input.hdr.toString('latin1', 0, 10);
  if (!sig.startsWith('#?RADIANCE') && !sig.startsWith('#?RGBE')) throw new Error(`"${input.name}" is not a Radiance .hdr file`);
  const run = async (b: Bakery) => {
    const thumb = await b.thumbnail({ hdr: input.hdr });
    return install(await nextAssetId(input.name), baseMeta(input, 'hdri', {}), { 'scene.hdr': input.hdr, 'thumb.png': thumb });
  };
  return bakery ? run(bakery) : withBakery(run);
}

/**
 * Bakes model-written three.js code into a library asset (spec §8): the code runs once in the isolated bakery page,
 * the result is exported to model.glb, and the code is kept as source.js only to regenerate it.
 */
export async function importProcedural(input: {
  name: string;
  tags: string[];
  code: string;
  params?: Record<string, unknown>;
  seed?: number;
  heightM?: number;
}): Promise<AssetMeta> {
  return withBakery(async (b) => {
    const out = await b.procedural(input.code, input.params ?? {}, input.seed ?? 1, input.heightM);
    const thumb = await b.thumbnail({ glb: out.glb });
    const source =
      `// Procedural asset "${input.name}". Body of create(THREE, params, rng); params=${JSON.stringify(input.params ?? {})}, ` +
      `seed=${input.seed ?? 1}${input.heightM ? `, scaled to ${input.heightM} m` : ''}\n${input.code}\n`;
    const meta = baseMeta({ name: input.name, tags: input.tags, source: 'procedural', license: 'CC0-1.0' }, 'procedural', {
      realSize: { height_m: out.stats.height_m },
      stats: out.stats,
    });
    return install(await nextAssetId(input.name), meta, { 'model.glb': out.glb, 'thumb.png': thumb, 'source.js': Buffer.from(source, 'utf8') });
  });
}
