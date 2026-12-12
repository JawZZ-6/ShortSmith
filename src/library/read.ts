import { open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { assertSafeId, libraryDir } from '../config.ts';

/** meta.json of a library asset (spec §6.3). */
export const AssetMetaSchema = z.object({
  id: z.string(),
  name: z.string(),
  tags: z.array(z.string()),
  kind: z.enum(['object', 'environment', 'hdri', 'material', 'procedural']),
  source: z.enum(['polyhaven', 'polypizza', 'meshy', 'tripo', 'procedural', 'user']),
  license: z.string(),
  realSize: z.object({ height_m: z.number() }).optional(),
  up: z.string().default('Y'),
  forward: z.string().default('-Z'),
  pivot: z.string().default('base'),
  animations: z.array(z.string()).default([]),
  createdAt: z.string(),
  generationPrompt: z.string().optional(),
  /**
   * What the model looks like, for the style's art rules: photoreal (scans, realistic textured models), stylized (low-poly,
   * cartoon, toy-like) or code-built (shapes made from code). Absent: inferred from the source (see style/art.ts).
   */
  look: z.enum(['photoreal', 'stylized', 'code-built', 'engineered']).optional(),
  /** A machine from the part kit: its type, parameter hash, parameters and build quality (design 2026-12-10 §1). */
  kit: z.object({ type: z.string(), hash: z.string(), params: z.record(z.string(), z.unknown()), quality: z.enum(['draft', 'detailed']) }).optional(),
  /** A J's-world canon asset (design 2026-12-11): its slot, the download it was prepared from, and the credit to show. */
  canon: z
    .object({
      slot: z.string(),
      sourceSha: z.string(),
      recipe: z.enum(['bike', 'static', 'rider']),
      recipeVersion: z.string(),
      /** Bike: a fingerprint of the map it was prepared with (an edited map makes it out of date). */
      mapSha: z.string().optional(),
      /** Static: the largest texture size it was prepared with (px); missing = 2048 (before 2026-12-12). */
      textureCap: z.number().optional(),
      /** Rider: the bikes his riding clips were fitted to. */
      bikes: z.array(z.string()).optional(),
      /** Rider: what he was fitted to, slot id -> stamp (a bike's download sha and recipe version, a gear download's sha). */
      fit: z.record(z.string(), z.string()).optional(),
      credit: z.object({ title: z.string(), author: z.string(), source: z.string(), license: z.string() }),
      /** Rider: the downloads he wears (helmet, boots), credited with him. */
      gear: z.array(z.object({ title: z.string(), author: z.string(), source: z.string(), license: z.string() })).optional(),
    })
    .optional(),
  /** Where the asset came from (e.g. a Poly Haven page), for licensing. */
  sourceUrl: z.string().optional(),
  /** Thumbnail file in the asset folder. */
  thumb: z.string().optional(),
  /** Measured size of a normalized model, in metres. */
  stats: z.object({ height_m: z.number(), width_m: z.number(), depth_m: z.number(), triangles: z.number() }).optional(),
  /** A rigged character: its rig convention, bone names and clips (strideM: metres one Walk/Run cycle covers). */
  character: z
    .object({
      rig: z.enum(['mixamo', 'rocketbox']),
      bones: z.array(z.string()),
      clips: z.record(z.string(), z.object({ durationSec: z.number(), strideM: z.number().optional() })),
    })
    .optional(),
});
export type AssetMeta = z.infer<typeof AssetMetaSchema>;

export class AssetError extends Error {
  readonly assetId: string;
  constructor(assetId: string, message: string) {
    super(message);
    this.name = 'AssetError';
    this.assetId = assetId;
  }
}

export function assetDir(id: string): string {
  assertSafeId(id, 'asset id');
  return path.join(libraryDir(), id);
}

/** The main file of an asset: scene.hdr for HDRIs, model.glb otherwise. */
export function mainFileName(meta: AssetMeta): string {
  return meta.kind === 'hdri' ? 'scene.hdr' : 'model.glb';
}

export async function readAsset(id: string): Promise<{ meta: AssetMeta; modelPath: string }> {
  const dir = assetDir(id);
  let raw: string;
  try {
    raw = await readFile(path.join(dir, 'meta.json'), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new AssetError(id, `Asset "${id}" not found in the library (${dir})`);
    }
    throw err;
  }
  let meta: AssetMeta;
  try {
    meta = AssetMetaSchema.parse(JSON.parse(raw));
  } catch (err) {
    throw new AssetError(id, `Asset "${id}" has an invalid meta.json (${path.join(dir, 'meta.json')}): ${(err as Error).message}`);
  }
  return { meta, modelPath: path.join(dir, mainFileName(meta)) };
}

/**
 * Cheap integrity check of an asset's main file. Returns an error message, or null when it looks sound.
 * GLB: 12-byte header with "glTF" magic, version 2, and a declared length equal to the file size.
 * HDR: Radiance header ("#?RADIANCE" or "#?RGBE").
 */
export async function verifyAssetFile(id: string, meta: AssetMeta, file: string): Promise<string | null> {
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
    return `Asset "${id}" is missing its file ${file}`;
  }
  const fh = await open(file, 'r');
  try {
    const head = Buffer.alloc(12);
    const { bytesRead } = await fh.read(head, 0, 12, 0);
    if (meta.kind === 'hdri') {
      const sig = head.subarray(0, bytesRead).toString('latin1');
      if (!sig.startsWith('#?RADIANCE') && !sig.startsWith('#?RGBE')) {
        return `Asset "${id}" is corrupt: ${file} is not a Radiance .hdr file`;
      }
      return null;
    }
    if (bytesRead < 12 || head.toString('latin1', 0, 4) !== 'glTF') {
      return `Asset "${id}" is corrupt: ${file} does not start with the glTF magic`;
    }
    const version = head.readUInt32LE(4);
    const declared = head.readUInt32LE(8);
    if (version !== 2) return `Asset "${id}" is corrupt: ${file} is glTF version ${version}, expected 2`;
    if (declared !== size) {
      return `Asset "${id}" is corrupt: ${file} declares ${declared} bytes but has ${size} (truncated?)`;
    }
    return null;
  } finally {
    await fh.close();
  }
}
