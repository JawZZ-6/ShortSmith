import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { BikeSpecsSchema } from './bike-specs.ts';
import { ROOT } from '../version.ts';

/**
 * J's world (design 2026-12-11): the fixed pack of downloaded models every episode uses. world/world.json pins each slot
 * to one Sketchfab download by its link and SHA-256; a bike slot also names its map file (which nodes are which parts).
 */

export const WORLD_DIR = path.join(ROOT, 'world');

const LICENSES = ['CC-BY-4.0', 'CC0-1.0', 'MIT'] as const;
const LICENSE_MSG = 'only CC-BY-4.0 or CC0-1.0 can go on a monetised channel (NonCommercial and other licences are refused)';
const hex = z.string().regex(/^[0-9a-f]{64}$/, 'a SHA-256 in lowercase hex');
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const WorldSlotSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/, 'use lowercase letters, digits and "-"'),
    kind: z.enum(['bike', 'engine', 'set', 'prop', 'gear', 'place', 'rider']),
    /** The Sketchfab page; matched against asset.extras.source inside the downloaded GLB. */
    source: z.url(),
    title: z.string().min(1),
    author: z.string().min(1),
    license: z.string().refine((l) => (LICENSES as readonly string[]).includes(l), LICENSE_MSG),
    /** SHA-256 of the download (not for the rider, whose files are pinned one by one). */
    sha256: hex.optional(),
    /** bike / static: prepared and installed alone. gear: worn by J, installed with him. rider: J himself. */
    recipe: z.enum(['bike', 'static', 'gear', 'rider']),
    /** Map file, relative to world/ (required for bikes). */
    map: z.string().min(1).optional(),
    note: z.string().optional(),
    /** Rider only: the GitHub commit and the files (path in the repo + SHA-256) the plugin downloads itself. */
    commit: z.string().regex(/^[0-9a-f]+$/).optional(),
    files: z.array(z.strictObject({ path: z.string().min(1), sha256: hex })).min(1).optional(),
    heightM: z.number().min(1.4).max(2.1).optional(),
    /** Rider only: the gear slots he wears. */
    gear: z.strictObject({ helmet: z.string(), boots: z.string() }).optional(),
    paint: z.strictObject({ helmet: colour, glass: colour }).optional(),
  })
  .refine((s) => s.license !== 'MIT' || s.kind === 'rider', { message: 'MIT is accepted only for the Rocketbox rider (J); ' + LICENSE_MSG, path: ['license'] })
  .refine((s) => s.kind === 'rider' || !!s.sha256, { message: 'pin the download with its sha256', path: ['sha256'] })
  .refine((s) => s.kind !== 'rider' || (!!s.commit && !!s.files && !!s.heightM && !!s.gear && !!s.paint), {
    message: 'a rider slot needs commit, files, heightM, gear and paint',
    path: ['files'],
  })
  .refine((s) => (s.kind === 'gear') === (s.recipe === 'gear') && (s.kind === 'rider') === (s.recipe === 'rider'), {
    message: 'gear uses the gear recipe and the rider the rider recipe',
    path: ['recipe'],
  })
  .refine((s) => s.kind !== 'bike' || !!s.map, { message: 'a bike slot needs a map file (map)', path: ['map'] })
  .refine((s) => (s.kind === 'bike') === (s.recipe === 'bike'), { message: 'bikes use the bike recipe, everything else the static one', path: ['recipe'] });
export type WorldSlot = z.infer<typeof WorldSlotSchema>;

export const WorldManifestSchema = z
  .strictObject({ version: z.literal(1), slots: z.array(WorldSlotSchema).min(1) })
  .refine((m) => new Set(m.slots.map((s) => s.id)).size === m.slots.length, { message: 'slot ids must be unique', path: ['slots'] });
export type WorldManifest = z.infer<typeof WorldManifestSchema>;

const patterns = z.array(z.string().min(1)).min(1);
const axis = z.enum(['+X', '-X', '+Y', '-Y', '+Z', '-Z']);
const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
/** An axis-aligned box [min, max] in the downloaded model's glTF axes and units (before the recipe scales it). */
const Box = z.tuple([Vec3, Vec3]).refine(([a, b]) => a.every((v, i) => v <= b[i]!), 'a box is [min, max] with min below max on every axis');

export const PART_NAMES = ['wheelFront', 'wheelRear', 'forkSlider', 'steer', 'swingarm', 'leverBrake', 'leverClutch', 'kickstand', 'chain'] as const;
export const POINT_NAMES = ['seat', 'gripLeft', 'gripRight', 'pegLeft', 'pegRight'] as const;
/** What a split box can name: a moving part, a rider contact point, or "axis" (pieces along the steering axis). */
/** Split labels: a part, a rider point, the steering axis, or "logo" (a badge moulded into a part: deleted). */
const SPLIT_LABELS: readonly string[] = [...PART_NAMES, ...POINT_NAMES, 'axis', 'logo'];

/** Which nodes of a downloaded bike are which moving parts (regexes on node names, case-insensitive). */
export const BikeMapSchema = z.strictObject({
  /** Axle-to-axle distance of the real bike, metres. */
  wheelbaseM: z.number().min(1).max(2),
  /** Where the wheelbase figure came from (maker's spec sheet). */
  wheelbaseSource: z.string().optional(),
  maxLeanDeg: z.number().min(10).max(65).default(50),
  /** The downloaded model's forward and up axes, before prep. */
  forward: axis,
  up: axis,
  parts: z.strictObject({
    wheelFront: patterns,
    wheelRear: patterns,
    steer: patterns,
    forkSlider: patterns,
    swingarm: patterns,
    leverBrake: patterns.optional(),
    leverClutch: patterns.optional(),
    kickstand: patterns.optional(),
    chain: patterns.optional(),
  }),
  /** Nodes whose long axis is the steering axis (default: the forkSlider group), e.g. all the fork tubes. */
  axis: patterns.optional(),
  /** Logo and badge nodes, deleted by the recipe. */
  logos: z.array(z.string().min(1)).default([]),
  /** Rider contact points: the centre of the matched nodes' bounds. */
  points: z.strictObject({ seat: patterns, gripLeft: patterns, gripRight: patterns, pegLeft: patterns, pegRight: patterns }),
  /** Steering lock either side (degrees), when the bike's own differs from the typical 35°. */
  steerLockDeg: z.number().min(15).max(50).optional(),
  /**
   * Nodes that hold several parts in one mesh (models grouped by material): each loose piece of a matched node whose
   * centre is inside a box is renamed <node>@<label>, so the parts and points patterns can pick it ("@swingarm$").
   * Pieces in no box keep the node's name. A box that catches nothing, or a piece in two labels' boxes, fails the prep.
   */
  split: z
    .array(
      z.strictObject({
        node: z.string().min(1),
        boxes: z.record(z.string(), z.array(Box).min(1)).superRefine((b, ctx) => {
          for (const k of Object.keys(b)) {
            if (!SPLIT_LABELS.includes(k)) ctx.addIssue({ code: 'custom', message: `split box "${k}" is not a part, a rider point, "axis" or "logo" (${SPLIT_LABELS.join(', ')})` });
          }
        }),
      }),
    )
    .optional(),
  /**
   * Logos printed in a texture: the rectangle [u0, v0, u1, v1] (fractions of the image, from its top-left) of the
   * named material's images (base colour, and the gloss, normal and other maps it uses: logos are often in those too) is
   * filled with the colour around it.
   */
  logoPaint: z
    .array(
      z.strictObject({
        material: z.string().min(1),
        uv: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]).refine(([a, b, c, d]) => a < c && b < d, 'uv is [u0, v0, u1, v1] with u0 < u1 and v0 < v1'),
      }),
    )
    .optional(),
  /**
   * Faces of a node whose centre is inside a box take another of the model's materials: fills the letter-shaped holes
   * cut into a panel (the paint behind them shows the maker's name), with the panel's own material.
   */
  faceMaterial: z.array(z.strictObject({ node: z.string().min(1), boxes: z.array(Box).min(1), material: z.string().min(1) })).optional(),
  /**
   * Plain paint and finish for the model's materials (downloads often lose their colours, or say "mirror" for
   * everything): colour (#rrggbb), metallic and roughness (0-1), each optional. A material not in the model fails.
   */
  materials: z
    .record(
      z.string(),
      z.strictObject({ color: colour.optional(), metallic: z.number().min(0).max(1).optional(), roughness: z.number().min(0).max(1).optional() }),
    )
    .optional(),
  /**
   * The real bike's figures for the riding physics (mass, power, rake, travel, tyre widths...), each cited in "sources"
   * (spec sheet, or "estimate" for figures a spec sheet does not give). Copied into rig.json; gaps get typical values.
   */
  physics: BikeSpecsSchema.partial().optional(),
});
export type BikeMap = z.infer<typeof BikeMapSchema>;

const View = z.strictObject({ eye: Vec3, look: Vec3, fovDeg: z.number().min(15).max(90) });
export const SPOT_IDS = ['bay-1', 'bay-2', 'bay-3', 'workbench', 'tool-wall', 'door'] as const;
export const SpotSchema = z.strictObject({
  /** Where it is on the floor (y 0) and which way something placed there faces (0 = -Z, + turns left). */
  at: Vec3,
  headingDeg: z.number().min(-360).max(360),
  /** Footprint [width, length], metres. */
  size: z.tuple([z.number().positive(), z.number().positive()]).optional(),
  views: z.strictObject({ wide: View, close: View, low: View }),
});

/** A set (the garage): its floor, repaints and the named spots and camera views scenes use. */
export const SetMapSchema = z.strictObject({
  /** The floor nodes: the recipe puts their top at y 0 and their footprint's middle at the origin. */
  floor: patterns,
  /** Logo nodes, deleted by the recipe. */
  logos: z.array(z.string().min(1)).default([]),
  /** Materials whose printed labels or posters are painted one plain colour (their base-colour image is dropped). */
  repaint: z.record(z.string(), colour).default({}),
  /** Spots in the downloaded model's glTF axes (metres); the recipe moves them with the model into spots.json. */
  spots: z.record(z.string(), SpotSchema).refine((s) => SPOT_IDS.every((id) => id in s), { message: `the garage needs the spots ${SPOT_IDS.join(', ')}` }),
  note: z.string().optional(),
});
export type SetMap = z.infer<typeof SetMapSchema>;
export type Spot = z.infer<typeof SpotSchema>;

export function loadManifest(file = path.join(WORLD_DIR, 'world.json')): WorldManifest {
  return WorldManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
}

/** The slot's set map (the garage). */
export function loadSetMap(slot: WorldSlot, dir = WORLD_DIR): SetMap {
  if (!slot.map) throw new Error(`Slot "${slot.id}" has no map file.`);
  return SetMapSchema.parse(JSON.parse(readFileSync(path.join(dir, slot.map), 'utf8')));
}

/** The slot's bike map. Throws a plain message when the slot has none or the file is not written yet. */
export function loadMap(slot: WorldSlot, dir = WORLD_DIR): BikeMap {
  if (!slot.map) throw new Error(`Slot "${slot.id}" has no map file.`);
  let raw: string;
  try {
    raw = readFileSync(path.join(dir, slot.map), 'utf8');
  } catch {
    throw new Error(`Slot "${slot.id}" has no map yet (${slot.map}): its parts have not been mapped, so it cannot be prepared.`);
  }
  return BikeMapSchema.parse(JSON.parse(raw));
}
