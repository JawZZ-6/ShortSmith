import { assetIdOf, type Scene } from './schema.ts';
import { readAsset } from '../library/read.ts';

const GROUND_TAGS = new Set(['ground', 'floor', 'terrain']);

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
  }
  for (const o of scene.objects) {
    if (!o.asset) continue;
    try {
      const { meta } = await readAsset(assetIdOf(o.asset));
      if (meta.tags.some((t) => GROUND_TAGS.has(t.toLowerCase()))) return `"${o.id}", tagged as ground`;
      const s = meta.stats;
      const k = typeof o.transform.scale === 'number' ? o.transform.scale : (o.transform.scale?.[1] ?? 1);
      if (s && Math.max(s.width_m, s.depth_m) * k >= 3 && s.height_m * k < 0.3 && Math.abs(o.transform.position[1] + s.height_m * k - y) <= 0.1) {
        return `"${o.id}", a wide flat model at ground level`;
      }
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
