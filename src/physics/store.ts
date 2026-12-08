import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { projectDir } from '../config.ts';
import { readAsset } from '../library/read.ts';
import { assetIdOf, type Scene } from '../scene/schema.ts';
import { bakePhysics, physicsEngine, type PhysicsBake, type Size } from './bake.ts';

export type StoredBake = PhysicsBake & { sceneHash: string };

/** Measured sizes (metres, before scale) of the scene's physics objects, from their assets' meta.json. */
export async function bodySizes(scene: Scene): Promise<Record<string, Size>> {
  const sizes: Record<string, Size> = {};
  for (const body of scene.physics?.bodies ?? []) {
    const o = scene.objects.find((x) => x.id === body.object);
    if (!o?.asset) continue;
    try {
      const { meta } = await readAsset(assetIdOf(o.asset));
      if (meta.stats) sizes[o.id] = { w: meta.stats.width_m, h: meta.stats.height_m, d: meta.stats.depth_m };
    } catch {
      // validation reports the missing asset
    }
  }
  return sizes;
}

/**
 * The scene's physics bake: physics.json when it was baked from this exact scene (and engine), else a fresh bake
 * written to physics.json. Null when the scene has no physics.
 */
export async function ensurePhysics(projectId: string, scene: Scene): Promise<StoredBake | null> {
  if (!scene.physics) return null;
  const sizes = await bodySizes(scene);
  const engine = await physicsEngine();
  const sceneHash = createHash('sha256').update(JSON.stringify({ v: 1, engine, scene, sizes })).digest('hex');
  const file = path.join(projectDir(projectId), 'physics.json');
  try {
    const stored = JSON.parse(await readFile(file, 'utf8')) as StoredBake;
    if (stored.sceneHash === sceneHash) return stored;
  } catch {
    // missing or unreadable: rebake
  }
  const bake: StoredBake = { ...(await bakePhysics(scene, sizes)), sceneHash };
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(bake) + '\n', 'utf8');
  await rename(tmp, file);
  return bake;
}
