import { z } from 'zod';

/**
 * The real figures a J's-world bike's riding physics needs (from the maker's spec sheet, cited in the bike's map under
 * "physics", copied into rig.json by the prep recipe). Figures a spec sheet does not give (centre of mass, tyre crown
 * radius) are typical values for the kind of bike, and are marked as estimates in the map's sources.
 */
export const BikeSpecsSchema = z.strictObject({
  /** Wet (ready to ride) mass, kg. */
  massKg: z.number().min(50).max(400),
  /** The rider with gear, kg. */
  riderMassKg: z.number().min(40).max(150).default(80),
  /** Height of the bike + rider centre of mass above the ground, m. */
  cogHeightM: z.number().min(0.3).max(1.2),
  /** Share of the bike + rider weight on the front wheel (0-1). */
  frontWeightShare: z.number().min(0.3).max(0.7),
  /** Peak power at the crank (or motor), kW. */
  powerKw: z.number().min(5).max(250),
  /** Tyre crown radius (about half the tyre's width), m: why a real bike leans a little more than atan(v²/gr). */
  tyreCrownFrontM: z.number().min(0.02).max(0.15),
  tyreCrownRearM: z.number().min(0.02).max(0.15),
  rakeDeg: z.number().min(15).max(35),
  trailM: z.number().min(0.03).max(0.2).optional(),
  forkTravelM: z.number().min(0.05).max(0.4),
  rearTravelM: z.number().min(0.05).max(0.4),
  /** Tyre grip (dry road, sport tyres about 1.1). */
  mu: z.number().min(0.3).max(1.6).default(1.1),
  /** How the rider rides it in corners unless a scene says otherwise. */
  riderStyle: z.enum(['inline', 'hangoff', 'leanout']).default('inline'),
  /** Where each figure came from (spec sheet pages; "estimate" for typical values). */
  sources: z.array(z.string()).default([]),
});
export type BikeSpecs = z.infer<typeof BikeSpecsSchema>;

/** A mid-size road bike, for scenes checked without an installed bike (and for figures a map leaves out). */
export const TYPICAL_SPECS: BikeSpecs = {
  massKg: 190,
  riderMassKg: 80,
  cogHeightM: 0.62,
  frontWeightShare: 0.5,
  powerKw: 80,
  tyreCrownFrontM: 0.06,
  tyreCrownRearM: 0.09,
  rakeDeg: 24,
  forkTravelM: 0.12,
  rearTravelM: 0.13,
  mu: 1.1,
  riderStyle: 'inline',
  sources: ['typical mid-size road bike (estimate)'],
};

/** The bike's figures with typical values filled in, and the names of the figures that were filled in. */
export function resolveSpecs(physics: Partial<BikeSpecs> | undefined): { specs: BikeSpecs; defaulted: string[] } {
  const p = physics ?? {};
  const defaulted = (Object.keys(TYPICAL_SPECS) as (keyof BikeSpecs)[]).filter((k) => k !== 'sources' && p[k] === undefined);
  return { specs: { ...TYPICAL_SPECS, ...p } as BikeSpecs, defaulted };
}
