import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ROOT } from '../version.ts';

/**
 * J's world (design 2026-12-11): the fixed pack of downloaded models every episode uses. world/world.json pins each slot
 * to one Sketchfab download by its link and SHA-256; a bike slot also names its map file (which nodes are which parts).
 */

export const WORLD_DIR = path.join(ROOT, 'world');

const LICENSES = ['CC-BY-4.0', 'CC0-1.0'] as const;
const LICENSE_MSG = 'only CC-BY-4.0 or CC0-1.0 can go on a monetised channel (NonCommercial and other licences are refused)';

export const WorldSlotSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/, 'use lowercase letters, digits and "-"'),
    kind: z.enum(['bike', 'engine', 'set', 'prop', 'gear', 'place']),
    /** The Sketchfab page; matched against asset.extras.source inside the downloaded GLB. */
    source: z.url(),
    title: z.string().min(1),
    author: z.string().min(1),
    license: z.string().refine((l) => (LICENSES as readonly string[]).includes(l), LICENSE_MSG),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'a SHA-256 in lowercase hex'),
    recipe: z.enum(['bike', 'static']),
    /** Map file, relative to world/ (required for bikes). */
    map: z.string().min(1).optional(),
    note: z.string().optional(),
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
});
export type BikeMap = z.infer<typeof BikeMapSchema>;

export function loadManifest(file = path.join(WORLD_DIR, 'world.json')): WorldManifest {
  return WorldManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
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
