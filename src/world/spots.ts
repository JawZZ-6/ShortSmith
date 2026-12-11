import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { SpotSchema, type Spot } from './manifest.ts';

/**
 * The garage's named spots and camera views (design 2026-12-11 §5), as the installed garage's spots.json holds them (in
 * the garage model's own space). Scenes name them instead of guessing coordinates: an object `"at": "garage:bay-1"`
 * stands at the spot facing its heading, and a camera shot `{ "type": "spot", "spot": "bay-1.close" }` is a held shot
 * from that view. Both are turned into plain positions before the scene is checked.
 */
export type Spots = Record<string, Spot>;
export const VIEW_NAMES = ['wide', 'close', 'low'] as const;

export async function loadSpots(garageDir: string): Promise<Spots> {
  return z.record(z.string(), SpotSchema).parse(JSON.parse(await readFile(path.join(garageDir, 'spots.json'), 'utf8')));
}

export function resolveSpot(spots: Spots, name: string): { at: [number, number, number]; headingDeg: number } {
  const s = spots[name];
  if (!s) throw new Error(`the garage has no spot "${name}" (spots: ${Object.keys(spots).join(', ')})`);
  return { at: s.at, headingDeg: s.headingDeg };
}

export function resolveView(spots: Spots, ref: string): { eye: [number, number, number]; look: [number, number, number]; fovDeg: number } {
  const [name, view] = ref.split('.');
  const s = name ? spots[name] : undefined;
  const all = Object.keys(spots).flatMap((n) => VIEW_NAMES.map((v) => `${n}.${v}`));
  if (!s || !view || !(view in s.views)) throw new Error(`the garage has no view "${ref}" (views: ${all.join(', ')})`);
  return s.views[view as (typeof VIEW_NAMES)[number]];
}

type V3 = [number, number, number];
type Json = Record<string, unknown>;

/** The garage object's placement in the scene: spots move with it (position, and its turn about Y). */
function placeOf(garage: Json | undefined): { p: V3; yaw: number } {
  const t = (garage?.transform ?? {}) as { position?: V3; rotation?: V3 };
  return { p: t.position ?? [0, 0, 0], yaw: t.rotation?.[1] ?? 0 };
}

function place(v: V3, g: { p: V3; yaw: number }): V3 {
  const a = (g.yaw * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return [r(g.p[0] + v[0] * c + v[2] * s), r(g.p[1] + v[1]), r(g.p[2] - v[0] * s + v[2] * c)];
}

/**
 * Replaces garage references in a raw scene (before the schema reads it): objects' `at: "garage:<spot>"` become their
 * transform's position and heading, shots of type "spot" become static shots. `spots` is null when no garage is installed.
 * Returns the problems with their paths; the scene is changed in place.
 */
export function resolveGarageRefs(scene: unknown, spots: Spots | null): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  if (!scene || typeof scene !== 'object') return out;
  const s = scene as { objects?: Json[]; camera?: Json[] };
  const objects = Array.isArray(s.objects) ? s.objects : [];
  const cameras = Array.isArray(s.camera) ? s.camera : [];
  const uses = objects.some((o) => typeof o.at === 'string') || cameras.some((c) => c.type === 'spot');
  if (!uses) return out;
  if (!spots) {
    out.push({ path: '', message: 'the scene uses garage spots, but the garage is not installed: run world_install (garage)' });
    return out;
  }
  const garage = objects.find((o) => o.asset === 'lib:garage');
  if (!garage) {
    out.push({ path: 'objects', message: 'garage spots need the garage in the scene: add an object with "asset": "lib:garage"' });
    return out;
  }
  const g = placeOf(garage);
  objects.forEach((o, i) => {
    if (o.at === undefined) return;
    const p = `objects[${i}].at`;
    const m = typeof o.at === 'string' ? /^garage:(.+)$/.exec(o.at) : null;
    if (!m) return void out.push({ path: p, message: 'at names a garage spot: "garage:<spot>", e.g. "garage:bay-1"' });
    try {
      const spot = resolveSpot(spots, m[1]!);
      const at = place(spot.at, g);
      const bike = o.bike as { path?: unknown; parked?: boolean } | undefined;
      if (bike?.path && !bike.parked) {
        out.push({ path: p, message: `a riding bike starts where its path starts: begin bike.path at ${JSON.stringify(at)} (garage:${m[1]}), or park it there` });
        return;
      }
      const t = (o.transform ?? {}) as { rotation?: V3; scale?: unknown };
      o.transform = { ...t, position: at, rotation: [0, Math.round((spot.headingDeg + g.yaw) * 1e4) / 1e4, 0] };
      delete o.at;
    } catch (err) {
      out.push({ path: p, message: (err as Error).message });
    }
  });
  cameras.forEach((c, i) => {
    if (c.type !== 'spot') return;
    const p = `camera[${i}].spot`;
    try {
      const v = resolveView(spots, String(c.spot ?? ''));
      const { spot: _spot, ...rest } = c;
      cameras[i] = { ...rest, type: 'static', position: place(v.eye, g), lookAt: place(v.look, g), fov: v.fovDeg };
    } catch (err) {
      out.push({ path: p, message: (err as Error).message });
    }
  });
  return out;
}
