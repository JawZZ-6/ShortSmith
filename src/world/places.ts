import path from 'node:path';
import { acgSetFiles, downloader, ensureAcgSet, ensurePolyHdri, materialsDir, type MapName } from '../kit/textures.ts';
import { existsSync } from 'node:fs';
import { bikeMotion } from './bike-path.ts';

/**
 * J's outdoor places (design 2026-12-11 §5): a road, a race track and a dirt trail, built by the renderer along a bike's
 * path from free CC0 textures (ambientCG) under a real sky (Poly Haven HDRI), all downloaded once per computer by
 * world_install. Sets and skies chosen by eye 2026-12-11.
 */
export const PLACE_SETS = {
  /** Road and track surface (light asphalt, darkened in the renderer). */
  asphalt: 'Asphalt031',
  /** The trail's packed dirt. */
  dirt: 'Ground103',
  /** Rough grass and earth: the country beside a road or a trail. */
  wild: 'Ground037',
  /** Mown grass: a race track's infield and run-off. */
  lawn: 'Grass004',
  /** A road's gravel shoulders. */
  gravel: 'Gravel023',
} as const;
export type PlaceSet = keyof typeof PLACE_SETS;

/**
 * Real skies with real country on their horizon (Poly Haven, CC0), per kind of place and light, at 4k so the hills
 * stay sharp behind a 1080 px frame. The place's own ground melts into the photo's ground with distance, so the road
 * runs on towards the photo's mountains, fields and trees.
 */
export const PLACE_SKIES = {
  road: { midday: 'alps_field', sunset: 'hilly_terrain_01', overcast: 'lythwood_field' },
  track: { midday: 'alps_field', sunset: 'hilly_terrain_01', overcast: 'lythwood_field' },
  trail: { midday: 'fouriesburg_mountain_midday', sunset: 'hilly_terrain_01', overcast: 'fouriesburg_mountain_cloudy' },
} as const;
export type PlaceKind = keyof typeof PLACE_SKIES;
export type PlaceSky = keyof (typeof PLACE_SKIES)['road'];
const SKY_IDS = [...new Set(Object.values(PLACE_SKIES).flatMap((k) => Object.values(k)))] as string[];

/**
 * Each sky's sun, measured from the 4k files (2026-12-11): where it sits in the photo (the centre of the brightest
 * 0.01 % of pixels; u across the panorama 0-1, elevation in degrees), its colour, and its light. The renderer lights the
 * place with a copy of the photo whose pixels brighter than `cap` (30 × the median sky luminance) are dimmed to it, and
 * the sun's light comes from the key light instead: `intensity` is the light those dimmed pixels carried (their excess
 * luminance × solid angle, the sun's irradiance in the photo's own units), so the total light is the photo's and
 * shadows get the photo's real sun-to-sky contrast (clear midday about 5-6 : 1, sunset about 1.2 : 1). Overcast skies
 * have no sun disc (cap null): their "sun" is the brightest patch of cloud and gives a weak, soft key light for contact
 * shadows only.
 */
export const SKY_SUNS: Record<string, { u: number; elevationDeg: number; color: string; intensity: number; softness: number; cap: number | null }> = {
  alps_field: { u: 0.6004, elevationDeg: 42.1, color: '#fff8ee', intensity: 6.87, softness: 0.2, cap: 7.74 },
  fouriesburg_mountain_midday: { u: 0.6, elevationDeg: 48.2, color: '#fff0db', intensity: 5.78, softness: 0.2, cap: 7.77 },
  hilly_terrain_01: { u: 0.5998, elevationDeg: 11.4, color: '#ffc64d', intensity: 2.45, softness: 0.3, cap: 13.02 },
  lythwood_field: { u: 0.8652, elevationDeg: 17.3, color: '#eef2ff', intensity: 0.6, softness: 1, cap: null },
  fouriesburg_mountain_cloudy: { u: 0.6077, elevationDeg: 32.8, color: '#fff4e8', intensity: 0.7, softness: 1, cap: null },
};

/**
 * The key light's direction (from the light into the scene) that matches a place's sun, for its sky turned by the
 * scene's environment.rotation plus the place's skyRotation (degrees). Matches the renderer: three.js reads the panorama
 * at u = atan2(z, x) / 2π + 0.5 and turns the photo by the inverse of the rotation.
 */
export function sunKeyDirection(skyId: string, rotationDeg: number): V3 {
  const sun = SKY_SUNS[skyId]!;
  const phi = (sun.u - 0.5) * 2 * Math.PI;
  const el = (sun.elevationDeg * Math.PI) / 180;
  const d = [Math.cos(phi) * Math.cos(el), Math.sin(el), Math.sin(phi) * Math.cos(el)];
  const a = -(rotationDeg * Math.PI) / 180;
  const x = Math.cos(a) * d[0]! - Math.sin(a) * d[2]!;
  const z = Math.sin(a) * d[0]! + Math.cos(a) * d[2]!;
  const r = (v: number) => Math.round(-v * 1000) / 1000 || 0;
  return [r(x), r(d[1]!), r(z)];
}

const angleDeg = (a: V3, b: V3) => {
  const n = (v: V3) => Math.hypot(...v);
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (n(a) * n(b));
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
};

/** The sky a place shows (null when the scene names its own HDRI, which then replaces the place's sky). */
function placeSky(scene: Raw, p: Raw): { id: string; rotation: number } | null {
  const env = (scene.environment ?? {}) as Raw;
  if (env.hdri) return null;
  const kind = (p.kind as PlaceKind) in PLACE_SKIES ? (p.kind as PlaceKind) : null;
  const light = ((p.sky as PlaceSky) ?? 'midday') in PLACE_SKIES.road ? ((p.sky as PlaceSky) ?? 'midday') : null;
  if (!kind || !light) return null;
  return { id: PLACE_SKIES[kind][light], rotation: Number(env.rotation ?? 0) + Number(p.skyRotation ?? 0) };
}

/**
 * Shadows must fall away from the sun in the sky: a key light more than 30° off the place's sun is a warning (the shot
 * may want it, but a viewer sees the sun on one side and shadows on the other). Checks the parsed scene.
 */
export function placeWarnings(scene: { objects: { custom?: string; params?: unknown }[]; environment?: unknown; lights?: { key?: { direction: V3 } } }): Issue[] {
  const i = scene.objects.findIndex((o) => o.custom === 'place');
  const key = scene.lights?.key;
  if (i < 0 || !key) return [];
  const sky = placeSky(scene as Raw, (scene.objects[i]!.params ?? {}) as Raw);
  if (!sky || SKY_SUNS[sky.id]!.cap === null) return [];
  const want = sunKeyDirection(sky.id, sky.rotation);
  const off = angleDeg(key.direction, want);
  if (off <= 30) return [];
  return [{ path: 'lights.key.direction', message: `the key light is ${Math.round(off)}° away from the sun in the place's sky, so shadows point the wrong way: leave lights.key out (it then comes from the sun) or use [${want.join(', ')}]; turn the sky with skyRotation to move the sun` }];
}

export const skyFile = (id: string) => path.join(materialsDir(), 'sky', `${id}_4k.hdr`);

/** This computer's place files, and what is still missing (set or sky ids). */
export function placeMaterialFiles(): { sets: Partial<Record<PlaceSet, Record<MapName, string>>>; skies: Record<string, string>; missing: string[] } {
  const sets: Partial<Record<PlaceSet, Record<MapName, string>>> = {};
  const skies: Record<string, string> = {};
  const missing: string[] = [];
  for (const [name, id] of Object.entries(PLACE_SETS) as [PlaceSet, string][]) {
    const f = acgSetFiles(id);
    if (f) sets[name] = f;
    else missing.push(id);
  }
  for (const id of SKY_IDS) {
    if (existsSync(skyFile(id))) skies[id] = skyFile(id);
    else missing.push(id);
  }
  return { sets, skies, missing };
}

export const NEEDS_PLACES =
  "Places need their free textures and skies, downloaded once per computer: run world_install (it fetches the CC0 road, " +
  'dirt and grass textures from ambientCG and the skies from Poly Haven), then preview again.';

/** Downloads the place textures and skies this computer does not have yet. Returns what it downloaded. */
export async function ensurePlaceMaterials(deps: { fetch?: typeof fetch } = {}): Promise<{ downloaded: string[] }> {
  const get = downloader('world_install', "the places' free textures from ambientCG and the skies from Poly Haven", deps);
  const downloaded: string[] = [];
  for (const id of Object.values(PLACE_SETS)) if (await ensureAcgSet(id, get)) downloaded.push(id);
  for (const id of SKY_IDS) if (await ensurePolyHdri(id, '4k', skyFile(id), get, 'world_install')) downloaded.push(id);
  return { downloaded };
}

interface Issue {
  path: string;
  message: string;
}
type V3 = [number, number, number];
type Raw = Record<string, unknown>;

/** With no key light, a place's sun becomes the key light (direction, colour and strength from its sky, scaled with environment.intensity like the sky's light). */
function fillSunKey(scene: Raw, p: Raw): void {
  const lights = (scene.lights ?? {}) as Raw;
  if (lights.key !== undefined || typeof lights !== 'object') return;
  const sky = placeSky(scene, p);
  if (!sky) return;
  const sun = SKY_SUNS[sky.id]!;
  const envIntensity = Number(((scene.environment ?? {}) as Raw).intensity ?? 1);
  const intensity = Math.min(20, Math.round(sun.intensity * envIntensity * 100) / 100);
  scene.lights = { ...lights, key: { direction: sunKeyDirection(sky.id, sky.rotation), color: sun.color, intensity, softness: sun.softness } };
}

/**
 * Fills each place's path from the bike it follows, in the raw scene before the schema reads it (`follow` stays, so the
 * scene still says what it meant). A parked bike's "path" is its spot and heading. With no key light, the place's sun
 * becomes the key light, so shadows fall away from the sun in the sky.
 */
export function resolvePlaceRefs(scene: unknown): Issue[] {
  const out: Issue[] = [];
  if (!scene || typeof scene !== 'object') return out;
  const objects = ((scene as Raw).objects ?? []) as Raw[];
  if (!Array.isArray(objects)) return out;
  objects.forEach((o, i) => {
    if (o?.custom !== 'place' || !o.params || typeof o.params !== 'object') return;
    const p = o.params as Raw;
    // The road lies where its path is: the place itself stays at the origin.
    const t = o.transform as { position?: unknown; rotation?: unknown; scale?: unknown } | undefined;
    if (t === undefined) o.transform = { position: [0, 0, 0] };
    else if (JSON.stringify(t.position) !== '[0,0,0]' || (t.rotation !== undefined && JSON.stringify(t.rotation) !== '[0,0,0]') || (t.scale !== undefined && t.scale !== 1)) {
      out.push({ path: `objects[${i}].transform`, message: 'a place lies where its road\'s path is: leave out its transform (or give position [0, 0, 0], no rotation or scale)' });
      return;
    }
    if (p.follow === undefined) {
      fillSunKey(scene as Raw, p);
      if (!p.path) out.push({ path: `objects[${i}].params`, message: 'a place needs a road to lay: give "follow": "<bike id>" (it follows that bike\'s path) or a "path"' });
      return;
    }
    const bike = objects.find((x) => x?.id === p.follow);
    if (!bike?.bike || typeof bike.bike !== 'object') {
      out.push({ path: `objects[${i}].params.follow`, message: `"${String(p.follow)}" is not a bike in this scene: follow names the bike whose path the road takes` });
      return;
    }
    if (p.path) {
      out.push({ path: `objects[${i}].params`, message: 'give a place either "follow" or "path", not both' });
      return;
    }
    fillSunKey(scene as Raw, p);
    const tr = (bike.transform ?? { position: [0, 0, 0] }) as { position: V3; rotation?: V3 };
    try {
      p.path = bikeMotion({ bike: bike.bike as never, transform: tr }).path;
    } catch {
      // The bike's own errors are reported by the schema.
    }
  });
  return out;
}
