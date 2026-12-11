import { Vector3 } from 'three';
import { glbInfo } from '../library/glb-info.ts';
import { readAsset } from '../library/read.ts';
import { evaluateScene } from '../runtime/evaluate.ts';
import { assetIdOf, type CameraShot, type Scene } from './schema.ts';
import { lookFix, lookOf, lookProblem } from '../style/art.ts';
import type { Style } from '../style/schema.ts';

/**
 * Model checks on a whole scene (warnings): the focal subject of a shot should be a detailed model, and one video should
 * not mix photoreal scans with low-poly cartoon models.
 */
export interface AssetWarning {
  path: string;
  message: string;
}

/** Below this, a model is too plain to carry a shot as its main subject. */
const HERO_MIN_TRIANGLES = 1500;

function aimOf(c: CameraShot): string | [number, number, number] {
  if (c.type === 'static' || c.type === 'dolly') return c.lookAt;
  if (c.type === 'frame') return c.object;
  return c.target;
}

export async function assetWarnings(scene: Scene, style: Style | null = null): Promise<AssetWarning[]> {
  const out: AssetWarning[] = [];
  const heroMin = style?.art.heroMinTriangles ?? HERO_MIN_TRIANGLES;
  const objects = scene.objects.filter((o) => o.asset);
  if (objects.length === 0) return out;

  // The focal subject of each shot: the object the camera aims at, else the model nearest the aim point.
  const heroes = new Map<string, string[]>();
  for (const c of scene.camera) {
    let id: string | undefined;
    const aim = aimOf(c);
    if (typeof aim === 'string') id = scene.objects.find((o) => o.id === aim && o.asset)?.id;
    else {
      try {
        const state = evaluateScene(scene, (c.from + c.to) / 2);
        const p = new Vector3(...aim);
        let best = Infinity;
        for (const o of objects) {
          const f = state.objects[o.id];
          if (!f || f.opacity < 0.2) continue;
          const d = p.distanceTo(new Vector3(...f.position));
          if (d < best) {
            best = d;
            id = o.id;
          }
        }
      } catch {
        // An unknown target is reported by the validator itself.
      }
    }
    if (id) heroes.set(id, [...(heroes.get(id) ?? []), c.shot]);
  }

  const checked = new Set<string>();
  for (const [objectId, shots] of heroes) {
    const o = scene.objects.find((x) => x.id === objectId)!;
    const assetId = assetIdOf(o.asset!);
    if (checked.has(assetId)) continue;
    checked.add(assetId);
    try {
      const { meta, modelPath } = await readAsset(assetId);
      if (meta.kind === 'hdri') continue;
      const at = `objects[${scene.objects.indexOf(o)}].asset`;
      const shotList = `shot${shots.length > 1 ? 's' : ''} ${shots.join(', ')}`;
      const problem = style ? lookProblem(style, lookOf(meta), { hero: true }) : null;
      if (problem) out.push({ path: at, message: `"${objectId}" is the main subject of ${shotList}, but ${problem}. ${lookFix(style!)}` });
      if (meta.character) continue;
      const info = await glbInfo(modelPath);
      if (style && !problem) {
        if (style.art.heroNeedsTextures && info.materials.textured === 0) {
          out.push({
            path: at,
            message:
              `"${objectId}" is the main subject of ${shotList} but has no textures, and the "${style.name}" look needs textured heroes: ` +
              'flat colours read as plastic or a toy. Use a textured model (a scan, a realistic import, text-to-3D).',
          });
        }
      }
      if (!meta.stats) continue;
      const tris = meta.stats.triangles;
      const plain = info.materials.textured === 0 && info.materials.count <= 2;
      const lowPolyStyle = meta.source === 'polypizza';
      if ((lowPolyStyle && tris < 500) || (!lowPolyStyle && (tris < heroMin || (plain && tris < 5000)))) {
        out.push({
          path: at,
          message:
            `"${objectId}" is the main subject of ${shotList} but it is a very plain model ` +
            `(${tris.toLocaleString('en-US')} triangles, ${info.materials.count} material${info.materials.count === 1 ? '' : 's'}, ` +
            `${info.materials.textured ? 'some textures' : 'no textures'}). Close up it reads as cheap: give the hero a detailed ` +
            'model (Blender with bevels and real materials, a Poly Haven scan, a NASA or Smithsonian model), or keep this one small or in the background.',
        });
      }
    } catch {
      // Missing assets are reported by the validator itself.
    }
  }

  // The style's art rules: every model in the look (heroes are checked above, more strictly).
  const flagged = new Set<string>();
  const sources = new Map<string, string[]>();
  for (const o of objects) {
    try {
      const assetId = assetIdOf(o.asset!);
      const { meta } = await readAsset(assetId);
      if (meta.kind === 'hdri') continue;
      const problem = style && !heroes.has(o.id) ? lookProblem(style, lookOf(meta)) : null;
      if (problem && !flagged.has(assetId)) {
        flagged.add(assetId);
        out.push({ path: `objects[${scene.objects.indexOf(o)}].asset`, message: `"${o.id}" (${assetId}) breaks the video's look: ${problem}. ${lookFix(style!)}` });
      }
      // One art style: photoreal scans and low-poly cartoon models clash in one video.
      const look = lookOf(meta);
      const group = look === 'photoreal' ? 'photoreal models' : look === 'stylized' ? 'low-poly or cartoon models' : null;
      if (group) sources.set(group, [...new Set([...(sources.get(group) ?? []), o.id])]);
    } catch {
      // reported elsewhere
    }
  }
  if (sources.size > 1) {
    const parts = [...sources].map(([group, ids]) => `${group}: ${ids.slice(0, 4).join(', ')}`);
    out.push({
      path: 'objects',
      message:
        `This video mixes ${parts.join(' with ')}. The two looks clash on screen. Pick one look for the video and replace ` +
        'the odd ones out (or keep the other style tiny and far away).',
    });
  }
  return out;
}
