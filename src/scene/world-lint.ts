import { evaluateScene } from '../runtime/evaluate.ts';
import { WORLD_EFFECTS, type EffectName } from './effects.ts';
import type { Scene } from './schema.ts';

/**
 * The "no void" rule: every shot shows a world behind its subject. A world is an HDRI sky the camera can see (no
 * environment.background hiding it) or a built-in world effect that is visible during the shot: a backdrop sky dome, a
 * studio sweep, a starfield or a galaxy. Without one the background is a flat colour, which reads as an empty black void.
 */
export interface VoidShot {
  shot: string;
  index: number;
  from: number;
  to: number;
}

const WORLD = new Set<string>(WORLD_EFFECTS as readonly EffectName[]);

export function hdriVisible(scene: Scene): boolean {
  return !!scene.environment.hdri && !scene.environment.background;
}

export function voidShots(scene: Scene): VoidShot[] {
  if (hdriVisible(scene)) return [];
  // J's garage is a world of its own: the camera is inside it.
  const worlds = scene.objects.filter((o) => (o.custom && WORLD.has(o.custom)) || o.asset === 'lib:garage');
  const out: VoidShot[] = [];
  scene.camera.forEach((c, index) => {
    const times = [c.from + (c.to - c.from) * 0.1, (c.from + c.to) / 2, c.to - (c.to - c.from) * 0.1];
    let seen = 0;
    for (const t of times) {
      let state;
      try {
        state = evaluateScene(scene, t);
      } catch {
        return; // the validator reports what breaks evaluation
      }
      if (worlds.some((o) => (state.objects[o.id]?.opacity ?? 0) >= 0.5)) seen++;
    }
    if (seen < times.length) out.push({ shot: c.shot, index, from: c.from, to: c.to });
  });
  return out;
}

/** One message per void shot, with how to fix it. `suggestion` is the style's backdrop, ready to paste. */
export function voidMessage(v: VoidShot, suggestion?: string): string {
  return (
    `shot "${v.shot}" (${v.from}-${v.to} s) has no world behind it: no visible HDRI sky and no backdrop, sweep, starfield ` +
    'or galaxy for the whole shot, so the background is a flat colour that reads as an empty black void. Give it a world: ' +
    'an HDRI sky (environment.hdri without environment.background), or a built-in world object such as ' +
    (suggestion ?? '{ "id": "world", "custom": "backdrop", "transform": { "position": [0, 0, 0] } }') +
    ', plus a ground or sweep under the subject (scene-author "Worlds").'
  );
}
