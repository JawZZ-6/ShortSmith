import { z } from 'zod';

/**
 * Built-in effects: real three.js objects the renderer builds itself, used as `custom: "<name>"` objects with `params`.
 * They exist because some things look flat and fake as a model or a picture on a plane: a galaxy is thousands of glowing
 * stars, an engine flame is light, not a solid cone. Shared by the validator (Node) and the render page (browser).
 */
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a hex colour like "#9cc4ff"');
const time = z.number().min(0);

/** A value that changes over time: a constant, or keys eased between ({ at: seconds, value }). */
const Keyed = z.union([
  z.number().min(0).max(1),
  z.array(z.strictObject({ at: time, value: z.number().min(0).max(1) })).min(1),
]);
export type KeyedValue = z.infer<typeof Keyed>;

export const GalaxyParams = z.strictObject({
  /** spiral (arms), barred (arms from a central bar) or elliptical (a smooth glowing ellipsoid). */
  shape: z.enum(['spiral', 'barred', 'elliptical']).default('spiral'),
  /** Radius of the disk in metres (scene units). */
  radius: z.number().positive().default(10),
  arms: z.number().int().min(1).max(6).default(2),
  /** How far each arm winds around the centre, in turns. */
  twist: z.number().min(0).max(3).default(1.2),
  /** Number of stars. More looks richer but renders slower (60k is plenty on a phone screen). */
  stars: z.number().int().min(1000).max(150_000).default(60_000),
  /** Disk thickness as a fraction of the radius. */
  thickness: z.number().min(0.005).max(0.6).default(0.06),
  /** Share of stars in the bright central bulge, 0-1. */
  bulge: z.number().min(0).max(1).default(0.25),
  coreColor: color.default('#ffd9a0'),
  armColor: color.default('#9cc4ff'),
  /** Pink star-forming knots along the arms, 0-1. */
  nebulae: z.number().min(0).max(1).default(0.35),
  /** Dark dust lanes along the arms, 0-1. */
  dust: z.number().min(0).max(1).default(0.5),
  /** Rotation of the inner disk in degrees per second (outer stars turn slower, like a real galaxy). 0 = still. */
  spin: z.number().min(-90).max(90).default(3),
  /** Star size in metres at radius 10 (scales with radius). */
  starSize: z.number().positive().default(0.06),
  brightness: z.number().min(0).max(4).default(1),
  seed: z.number().int().default(1),
});
export type GalaxyParams = z.infer<typeof GalaxyParams>;

export const ThrusterParams = z.strictObject({
  /** Flame length in metres at full throttle. The flame starts at the object's origin and points along its local -Y. */
  length: z.number().positive().default(2),
  /** Nozzle radius in metres (match the engine bell's opening). */
  radius: z.number().positive().default(0.3),
  /** Outer flame colour (blue-white for hydrogen or ion engines, orange for kerosene). */
  color: color.default('#6fb8ff'),
  coreColor: color.default('#ffffff'),
  /** 0 (off) to 1 (full), or keys such as [{ "at": 18.2, "value": 0 }, { "at": 18.6, "value": 1 }] (eased between). */
  throttle: Keyed.default(1),
  /** How much the flame flickers, 0-1. */
  flicker: z.number().min(0).max(1).default(0.35),
  /** Light the flame casts on the hull and nearby objects (0 = none). */
  light: z.number().min(0).max(10).default(1),
  brightness: z.number().min(0).max(4).default(1),
  seed: z.number().int().default(1),
});
export type ThrusterParams = z.infer<typeof ThrusterParams>;

export const StarfieldParams = z.strictObject({
  /** Stars fill a shell from radius/4 to radius around the object's position, so a moving camera sees real parallax. */
  radius: z.number().positive().default(300),
  stars: z.number().int().min(500).max(60_000).default(8000),
  /** Star size in metres at distance 100. */
  starSize: z.number().positive().default(0.35),
  /** Share of stars tinted blue or orange instead of white, 0-1. */
  tint: z.number().min(0).max(1).default(0.35),
  /** A faint band of extra stars across the sky (like the Milky Way seen from Earth), 0-1. */
  band: z.number().min(0).max(1).default(0.4),
  brightness: z.number().min(0).max(4).default(1),
  seed: z.number().int().default(1),
});
export type StarfieldParams = z.infer<typeof StarfieldParams>;

export const PlanetParams = z.strictObject({
  /** earthlike (oceans, land, ice caps), rocky (grey-brown, moon-like), gas (banded giant), ice, lava, or none (only the
   * atmosphere and clouds, to wrap around a planet model you already have: match its radius). */
  surface: z.enum(['earthlike', 'rocky', 'gas', 'ice', 'lava', 'none']).default('earthlike'),
  /** Radius in metres. */
  radius: z.number().positive().default(1),
  /** Cloud cover, 0-1 (earthlike default 0.5; 0 for none). */
  clouds: z.number().min(0).max(1).optional(),
  /** The glowing rim of air, 0-1. */
  atmosphere: z.number().min(0).max(1).default(0.6),
  atmosphereColor: color.default('#6fa8ff'),
  /** Main surface colour override (land, bands or rock). */
  color: color.optional(),
  /** Ocean colour (earthlike). */
  oceanColor: color.default('#0b2a5e'),
  /** Direction the sunlight comes from (world space); the far side is night. */
  sun: z.tuple([z.number(), z.number(), z.number()]).default([1, 0.25, 0.6]),
  /** Turn in degrees per second about the planet's own axis (clouds drift a little faster). */
  spin: z.number().min(-90).max(90).default(2),
  seed: z.number().int().default(1),
});
export type PlanetParams = z.infer<typeof PlanetParams>;

/**
 * A world behind everything: a huge sky dome with a colour gradient (top, horizon, bottom), soft haze and out-of-focus
 * glows. It lights nothing (the HDRI or the studio light does that); it is what the camera sees instead of a flat colour.
 * Put it at the scene's centre; the camera must stay inside its radius.
 */
export const BackdropParams = z.strictObject({
  radius: z.number().positive().max(1500).default(600),
  top: color.default('#2b3b55'),
  horizon: color.default('#c9b79c'),
  bottom: color.default('#3a2f26'),
  /** Where the horizon sits, as the sine of the elevation (-0.5 below eye level to 0.6 above). */
  horizonHeight: z.number().min(-0.5).max(0.6).default(0.05),
  /** How wide the blend around the horizon is, 0.05 (a sharp line) to 1 (one smooth gradient). */
  softness: z.number().min(0.05).max(1).default(0.35),
  /** Soft round out-of-focus lights in the distance (bokeh), 0-60. */
  glows: z.number().int().min(0).max(60).default(24),
  glowColor: color.default('#ffd9a0'),
  /** Glow size as a fraction of the sky, 0.01-0.3. */
  glowSize: z.number().min(0.01).max(0.3).default(0.045),
  glowStrength: z.number().min(0).max(2).default(0.5),
  /** Soft cloudy variation over the gradient, 0-1. */
  haze: z.number().min(0).max(1).default(0.25),
  brightness: z.number().min(0).max(4).default(1),
  seed: z.number().int().default(1),
});
export type BackdropParams = z.infer<typeof BackdropParams>;

/**
 * A studio cyclorama: a floor that curves up into a back wall with no visible corner, so the subject stands in an
 * endless seamless space. Origin at the floor's centre, the wall at -Z (behind a subject at the origin seen from +Z).
 */
export const SweepParams = z.strictObject({
  width: z.number().positive().default(14),
  /** Floor depth in front of the curve, metres. */
  depth: z.number().positive().default(10),
  /** Wall height above the curve, metres. */
  height: z.number().positive().default(8),
  /** Radius of the curve between floor and wall, metres. */
  curve: z.number().positive().default(2.5),
  color: color.default('#e9e6e0'),
  roughness: z.number().min(0).max(1).default(0.7),
  metalness: z.number().min(0).max(1).default(0),
});
export type SweepParams = z.infer<typeof SweepParams>;

/**
 * A ground that fades out at its edge: earth, sand or stone (noise), floor tiles, wooden planks or a plain surface, with
 * real roughness. Lying flat at the object's position; scale it with radius, not the transform.
 */
export const GroundParams = z.strictObject({
  radius: z.number().positive().max(500).default(40),
  pattern: z.enum(['noise', 'tiles', 'planks', 'plain']).default('noise'),
  color: color.default('#7a6a55'),
  /** The pattern's second colour (patches, grout, board seams). */
  color2: color.default('#5c4f40'),
  /** Size of one pattern unit in metres (a tile, a board's width, a noise patch). */
  scale: z.number().positive().default(1),
  roughness: z.number().min(0).max(1).default(0.85),
  metalness: z.number().min(0).max(1).default(0),
  /** Share of the radius over which the edge fades out, 0 (hard edge) to 0.9. */
  fade: z.number().min(0).max(0.9).default(0.35),
  seed: z.number().int().default(1),
});
export type GroundParams = z.infer<typeof GroundParams>;

const V3 = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);

/**
 * An outdoor place for J's rides (J's world, design 2026-12-11 §5): a road, a race track or a dirt trail laid along a
 * bike's path, in open country under a real sky. The surface, verges and the sky are free CC0 textures and HDRIs
 * (ambientCG, Poly Haven) downloaded once per computer by world_install. The ground is flat at y = 0 beyond the road;
 * the road follows the path's heights.
 */
export const PlaceParams = z.strictObject({
  /** road: a two-lane country road with white lines and gravel shoulders; track: a wide race track with red and white
   * kerbs in the corners; trail: a narrow dirt trail through rough grass. */
  kind: z.enum(['road', 'track', 'trail']),
  /** The sky (and the light it gives): midday sun, sunset or overcast. */
  sky: z.enum(['midday', 'sunset', 'overcast']).default('midday'),
  /** The id of the bike whose path the road follows (filled into path when the scene loads). */
  follow: z.string().optional(),
  /** The road's centreline on the ground (metres, at least 2 points); from `follow` when that is given. */
  path: z.array(V3).min(2).optional(),
  /** How far the road carries on, straight, before the path's start and after its end (metres). */
  extend: z.number().min(0).max(1000).default(150),
  /** How far the open ground reaches around (metres). */
  radius: z.number().min(50).max(3000).default(800),
  /** Turns the sky about the vertical (degrees), to put the sun where the shot wants it. */
  skyRotation: z.number().default(0),
  seed: z.number().int().default(1),
});
export type PlaceParams = z.infer<typeof PlaceParams>;

/** Road widths (m) and what lies beside them, per kind. */
export const PLACE_KINDS = {
  road: { width: 7, shoulder: 0.9 },
  track: { width: 12, shoulder: 0 },
  trail: { width: 2.4, shoulder: 0 },
} as const;

export const EFFECTS = {
  galaxy: GalaxyParams,
  thruster: ThrusterParams,
  starfield: StarfieldParams,
  planet: PlanetParams,
  backdrop: BackdropParams,
  sweep: SweepParams,
  ground: GroundParams,
  place: PlaceParams,
} as const;

/** Effects that fill what the camera sees behind the subject: a shot with none of these (and no HDRI sky) is a void. */
export const WORLD_EFFECTS: readonly EffectName[] = ['backdrop', 'sweep', 'starfield', 'galaxy', 'place'];
export type EffectName = keyof typeof EFFECTS;

export function isEffect(name: string): name is EffectName {
  return Object.hasOwn(EFFECTS, name);
}

/** Smoothly eased value of a keyed param at time t. */
export function keyedAt(v: KeyedValue, t: number): number {
  if (typeof v === 'number') return v;
  const keys = [...v].sort((a, b) => a.at - b.at);
  if (t <= keys[0].at) return keys[0].value;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (t <= b.at) {
      const u = b.at === a.at ? 1 : (t - a.at) / (b.at - a.at);
      const s = u * u * (3 - 2 * u);
      return a.value + (b.value - a.value) * s;
    }
  }
  return keys[keys.length - 1].value;
}
