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
      if (bike.bike.parked) {
        out.push({ path: p, message: `J cannot ride ${bike.id} while it is parked on its kickstand: drop "parked" and give it a path and speed` });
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
  // A riding clip sits J on a seat: it only plays while that bike holds him, never in mid-air.
  const fmt = (t: number) => `${+t.toFixed(2)}s`;
  for (const [i, o] of scene.objects.entries()) {
    const a = o.animation;
    if (!a || (await canon(o.asset))?.recipe !== 'rider') continue;
    const segs = [{ clip: a.clip, at: 0 }, ...(a.then ?? [])];
    for (const [k, seg] of segs.entries()) {
      const m = /^ride-(.+)-(neutral|tuck|footdown)$/.exec(seg.clip);
      if (!m) continue;
      const end = Math.min(segs[k + 1]?.at ?? duration, duration);
      if (end <= seg.at) continue;
      const holders: { from: number; until: number }[] = [];
      for (const h of o.attach ?? []) {
        const bike = scene.objects.find((x) => x.id === h.to);
        if (bike?.bike && (await canon(bike.asset))?.slot === m[1]) holders.push({ from: h.from, until: h.until ?? Infinity });
      }
      // The first moment inside [seg.at, end) that no hold covers.
      let t = seg.at;
      for (let moved = true; moved && t < end; ) {
        moved = false;
        for (const h of holders) if (h.from <= t + 1e-6 && h.until > t + 1e-6) { t = h.until; moved = true; }
      }
      if (t < end - 1e-6) {
        out.push({ path: `objects[${i}].animation`, message: `J plays ${seg.clip} from ${fmt(t)} to ${fmt(end)} while no ${m[1]} holds him: hold him with attach on that bike, or switch to idle or walk` });
      }
    }
  }
  return out;
}
