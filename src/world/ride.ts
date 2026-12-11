import { readAsset } from '../library/read.ts';
import { assetIdOf, type Scene, type SceneObject } from '../scene/schema.ts';
import { RIDE_POSES, rideClip } from './rider.ts';

/**
 * J on a bike (design 2026-12-11 §4): J is held by the bike object (attach, no node or offset) and plays the riding clip
 * fitted to that bike, which already sits him on its seat with his hands on its grips and feet on its pegs.
 */

interface Issue {
  path: string;
  message: string;
}

/** The clips an object plays between t0 and t1 (its first clip from 0, each `then` from its `at`). */
export function clipsDuring(o: SceneObject, t0: number, t1: number): string[] {
  const a = o.animation;
  if (!a) return [];
  const segs = [{ clip: a.clip, at: 0 }, ...(a.then ?? [])];
  return segs.filter((s, i) => s.at < t1 && (segs[i + 1]?.at ?? Infinity) > t0).map((s) => s.clip);
}

/** The clip active at time t, if any. */
export function clipAt(o: SceneObject, t: number): string | undefined {
  return clipsDuring(o, t, t + 1e-6)[0];
}

export async function checkRides(scene: Scene): Promise<Issue[]> {
  const out: Issue[] = [];
  const { duration } = scene.format;
  const canon = async (asset: string | undefined) => (asset ? (await readAsset(assetIdOf(asset)).catch(() => null))?.meta.canon : undefined);
  for (const [i, o] of scene.objects.entries()) {
    for (const [k, h] of (o.attach ?? []).entries()) {
      const bike = scene.objects.find((x) => x.id === h.to);
      if (!bike?.bike) continue;
      const bikeCanon = await canon(bike.asset);
      if (bikeCanon?.recipe !== 'bike') continue;
      const p = `objects[${i}].attach[${k}]`;
      if ((await canon(o.asset))?.recipe !== 'rider') {
        out.push({ path: p, message: "only J rides J's bikes: use lib:j" });
        continue;
      }
      if (h.node || h.childNode || h.offset || h.rotation) {
        out.push({ path: p, message: `J sits on ${bike.id} by his riding clip: remove node, childNode, offset and rotation from the hold` });
      }
      const ok = RIDE_POSES.map((pose) => rideClip(bikeCanon.slot, pose));
      const during = clipsDuring(o, h.from, h.until ?? duration + 1);
      if (!during.length || during.some((c) => !ok.includes(c))) {
        out.push({ path: `objects[${i}].animation`, message: `J rides ${bike.id} with ${ok.slice(0, -1).join(', ')} or ${ok.at(-1)}` });
      }
    }
  }
  return out;
}
