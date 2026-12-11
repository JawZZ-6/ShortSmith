import { z } from 'zod';
import { BikeSpecsSchema } from './bike-specs.ts';

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);

/**
 * What the bike prep recipe measured on a prepared bike (glTF axes: forward −Z, up +Y, right +X, metres, origin under
 * the midpoint of the tyre contact patches). The renderer moves the GLB's grp_<group> nodes with it.
 */
export const BikeRigSchema = z.strictObject({
  wheelbaseM: z.number().positive(),
  wheelRadiusFront: z.number().positive(),
  wheelRadiusRear: z.number().positive(),
  axleFront: Vec3,
  axleRear: Vec3,
  /** The steering axis: a point on it and its unit direction (pointing up). */
  steerAxis: z.strictObject({ origin: Vec3, dir: Vec3 }),
  swingarmPivot: Vec3,
  forkTravelM: z.number().positive(),
  /**
   * Rider contact points. Recipe 2: each grip point is the middle of that side's grip and each peg point the middle of
   * that side's peg on its top (recipe 1 measured the bar end and the peg tip); seat is the seat's highest point.
   */
  points: z.strictObject({ seat: Vec3, gripLeft: Vec3, gripRight: Vec3, pegLeft: Vec3, pegRight: Vec3 }),
  /** Each grip's long axis, a unit vector pointing outwards (recipe 2). */
  gripAxisLeft: Vec3.optional(),
  gripAxisRight: Vec3.optional(),
  /** The seat's height along the bike's centreline, [z, y] pairs front to back (recipe 2). */
  seatProfile: z.array(z.tuple([z.number(), z.number()])).optional(),
  /** The grp_<name> nodes in the GLB. */
  groups: z.array(z.string()),
  maxLeanDeg: z.number(),
  /** Steering lock either side, degrees (older rig.json files lack it: a typical 35°). */
  steerLockDeg: z.number().positive().default(35),
  /**
   * The kickstand, when the map names one (recipe 3): the hinge end (pivot), the far end (foot) as drawn, and the hinge's
   * unit axis (turning the leg about it by + swings the foot down and out). Parked bikes stand on it.
   */
  kickstand: z.strictObject({ pivot: Vec3, foot: Vec3, hinge: Vec3 }).optional(),
  /** The real figures for the riding physics (from the map's "physics", recipe 2); typical values fill the gaps. */
  physics: BikeSpecsSchema.partial().optional(),
});
export type BikeRig = z.infer<typeof BikeRigSchema>;
