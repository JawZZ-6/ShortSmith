import { assetIdOf, type Scene, type SceneObject } from './schema.ts';
import { readAsset, type AssetMeta } from '../library/read.ts';

const GROUND_TAGS = new Set(['ground', 'floor', 'terrain']);

/** A ground model: tagged ground/floor/terrain, or wide and flat at ground level (≥ 3 m across, < 0.3 m tall, top within 0.1 m of groundY). */
export function isGroundAsset(meta: AssetMeta, transform: SceneObject['transform'], groundY: number): 'tagged' | 'flat' | null {
  if (meta.tags.some((t) => GROUND_TAGS.has(t.toLowerCase()))) return 'tagged';
  const s = meta.stats;
  const k = typeof transform.scale === 'number' ? transform.scale : (transform.scale?.[1] ?? 1);
  if (s && Math.max(s.width_m, s.depth_m) * k >= 3 && s.height_m * k < 0.3 && Math.abs(transform.position[1] + s.height_m * k - groundY) <= 0.1) return 'flat';
  return null;
}

/**
 * Which ground takes the key light's shadows (design §7): a built-in ground or sweep, an asset tagged ground/floor/terrain,
 * or a wide flat model at ground level (≥ 3 m across, < 0.3 m tall, top within 0.1 m of lights.ground.y); with none, an
 * invisible shadow catcher. Null when the scene has no key light. The text says which rule applied.
 */
export async function groundRule(scene: Scene): Promise<string | null> {
  const lights = scene.lights;
  if (!lights?.key) return null;
  if (lights.ground === null) return 'ground shadows are off (lights.ground is null)';
  const y = lights.ground?.y ?? 0;
  for (const o of scene.objects) {
    if (o.custom === 'ground') return `the built-in ground effect ("${o.id}")`;
    if (o.custom === 'sweep') return `the built-in studio sweep ("${o.id}")`;
    if (o.custom === 'place') return `the place's road and ground ("${o.id}")`;
  }
  for (const o of scene.objects) {
    if (!o.asset) continue;
    try {
      const { meta } = await readAsset(assetIdOf(o.asset));
      const ground = isGroundAsset(meta, o.transform, y);
      if (ground === 'tagged') return `"${o.id}", tagged as ground`;
      if (ground === 'flat') return `"${o.id}", a wide flat model at ground level`;
    } catch {
      // A missing asset is reported elsewhere.
    }
  }
  return `no ground object: an invisible shadow catcher at y = ${y} shows the shadows`;
}

/** True when the renderer should add the invisible shadow catcher. */
export function needsCatcher(rule: string | null): boolean {
  return !!rule && rule.startsWith('no ground object');
}
