import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { findBlender, NO_BLENDER, runBlender } from '../assets/blender.ts';
import { ROOT } from '../version.ts';
import type { BikeMap, SetMap, Spot } from './manifest.ts';
import { BikeRigSchema, type BikeRig } from './rig.ts';
import type { RiderInput, RiderReport } from './rider.ts';

export type RecipeKind = 'bike' | 'static' | 'rider';

/** Bump when a recipe's output changes, so world_status reports installed copies as out of date. */
export const RECIPE_VERSION: Record<RecipeKind, string> = { bike: '3', static: '1', rider: '7' };

export const RECIPE_DIR = path.join(ROOT, 'blender', 'recipes');

export interface RecipeResult {
  glb: string;
  rig: BikeRig | null;
  triangles: number;
  /** The rider recipe's report (clips, bones, height). */
  rider?: RiderReport;
  /** A set's spots and views, moved with the model (static recipe with a set map). */
  spots?: Record<string, Spot>;
}

/**
 * Runs a prep recipe in headless Blender: input GLB in, model.glb (+ rig.json for bikes) and report.json out in outDir.
 * Recipes only select, separate, move origins, scale, rotate, delete logos and resize textures; they never add shapes.
 */
export async function runRecipe(
  kind: RecipeKind,
  input: string,
  map: BikeMap | SetMap | RiderInput | null,
  outDir: string,
  deps: { exe?: string; timeoutMs?: number } = {},
): Promise<RecipeResult> {
  if (kind === 'bike' && !map) throw new Error('The bike recipe needs the bike map.');
  if (kind === 'rider' && !map) throw new Error('The rider recipe needs its input (gear, clips, bikes).');
  const exe = deps.exe ?? findBlender();
  if (!exe) throw new Error(NO_BLENDER);
  const mapFile = path.join(outDir, 'map.json');
  await writeFile(mapFile, JSON.stringify(map ?? {}), 'utf8');
  const script = path.join(RECIPE_DIR, `${kind}.py`);
  const timeout = deps.timeoutMs ?? (Number(process.env.SHORTSMITH_BLENDER_TIMEOUT_SEC) || 600) * 1000;
  try {
    await runBlender(exe, script, outDir, timeout, [input, mapFile, outDir]);
  } catch (err) {
    const msg = (err as Error).message.replace('The Blender code failed', `The ${kind} prep recipe failed`);
    const why = /RECIPE_ERROR: (.*)/.exec(msg)?.[1];
    throw new Error(why ? `The ${kind} prep recipe stopped: ${why}` : msg);
  }
  const report = JSON.parse(await readFile(path.join(outDir, 'report.json'), 'utf8')) as RiderReport;
  const rig = kind === 'bike' ? BikeRigSchema.parse(JSON.parse(await readFile(path.join(outDir, 'rig.json'), 'utf8'))) : null;
  const spotsRaw = kind === 'static' ? await readFile(path.join(outDir, 'spots.json'), 'utf8').catch(() => null) : null;
  return {
    glb: path.join(outDir, 'model.glb'),
    rig,
    triangles: report.triangles,
    ...(kind === 'rider' ? { rider: report } : {}),
    ...(spotsRaw ? { spots: JSON.parse(spotsRaw) as Record<string, Spot> } : {}),
  };
}
