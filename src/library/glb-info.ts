import { readFile, stat } from 'node:fs/promises';
import { modelTriangleBudget } from '../gpu-tier.ts';

/** What a .glb holds, read from its JSON chunk without loading it: node names and each clip's length in seconds. */
export interface GlbInfo {
  nodes: string[];
  clips: Record<string, number>;
  /** Materials, how many use a texture (colour, normal or roughness map), and the embedded images. */
  materials: { count: number; textured: number; images: number };
}

interface GltfJson {
  nodes?: { name?: string }[];
  accessors?: { max?: number[] }[];
  animations?: { name?: string; samplers?: { input: number }[] }[];
  materials?: { pbrMetallicRoughness?: { baseColorTexture?: object; metallicRoughnessTexture?: object }; normalTexture?: object }[];
  images?: object[];
}

/** Parses the JSON chunk of a binary glTF. Throws on anything that is not a GLB. */
export function parseGlbJson(bytes: Buffer): GltfJson {
  if (bytes.length < 20 || bytes.readUInt32LE(0) !== 0x46546c67) throw new Error('not a binary glTF (.glb) file');
  const len = bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(16) !== 0x4e4f534a || 20 + len > bytes.length) throw new Error('the .glb has no JSON chunk');
  return JSON.parse(bytes.toString('utf8', 20, 20 + len)) as GltfJson;
}

export function glbInfoOf(json: GltfJson): GlbInfo {
  const nodes = (json.nodes ?? []).map((n) => n.name ?? '').filter(Boolean);
  const clips: Record<string, number> = {};
  for (const [i, a] of (json.animations ?? []).entries()) {
    let end = 0;
    for (const s of a.samplers ?? []) end = Math.max(end, json.accessors?.[s.input]?.max?.[0] ?? 0);
    clips[a.name || `animation_${i}`] = Math.round(end * 1000) / 1000;
  }
  const mats = json.materials ?? [];
  const textured = mats.filter((m) => m.pbrMetallicRoughness?.baseColorTexture || m.pbrMetallicRoughness?.metallicRoughnessTexture || m.normalTexture).length;
  return { nodes, clips, materials: { count: mats.length, textured, images: (json.images ?? []).length } };
}

const cache = new Map<string, { mtimeMs: number; size: number; info: GlbInfo }>();

/** Node names and clip lengths of the .glb at file (cached until the file changes). */
export async function glbInfo(file: string): Promise<GlbInfo> {
  const s = await stat(file);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === s.mtimeMs && hit.size === s.size) return hit.info;
  const info = glbInfoOf(parseGlbJson(await readFile(file)));
  cache.set(file, { mtimeMs: s.mtimeMs, size: s.size, info });
  return info;
}

/**
 * Above this many triangles a model slows renders and is usually a sign of over-detailed authored geometry
 * (50k on onboard graphics, 200k with a dedicated card: see src/gpu-tier.ts).
 */
export const triangleBudget = modelTriangleBudget;
/** Clips longer than this are usually a whole performance baked into one clip instead of short reusable ones. */
export const LONG_CLIP_SEC = 8;

/** Warnings about a model a user or the model is adding: too many triangles, clips that are whole performances. */
export function modelWarnings(info: GlbInfo, triangles: number | undefined, narrationSec?: number): string[] {
  const out: string[] = [];
  const budget = triangleBudget();
  if (triangles !== undefined && triangles > budget) {
    out.push(
      `${triangles.toLocaleString('en-US')} triangles is heavy (budget about ${budget.toLocaleString('en-US')} on this computer): renders get slower; ` +
        'use a lighter model or fewer details.',
    );
  }
  for (const [name, sec] of Object.entries(info.clips)) {
    if (narrationSec !== undefined && Math.abs(sec - narrationSec) < 1) {
      out.push(
        `clip "${name}" lasts ${sec} s, the length of the whole narration: a performance timed to one take breaks when the narration ` +
          'changes. Use short reusable clips (idle, attack, dodge, jump, fall...) and place them in the scene with animation.then.',
      );
    } else if (sec > LONG_CLIP_SEC) {
      out.push(
        `clip "${name}" lasts ${sec} s (more than ${LONG_CLIP_SEC} s): long clips are usually a whole performance baked in. Prefer short ` +
          'reusable clips (idle, attack, dodge, jump, fall...) chained in the scene with animation.then.',
      );
    }
  }
  return out;
}
