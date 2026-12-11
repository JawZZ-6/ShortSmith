import { z } from 'zod';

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
  points: z.strictObject({ seat: Vec3, gripLeft: Vec3, gripRight: Vec3, pegLeft: Vec3, pegRight: Vec3 }),
  /** The grp_<name> nodes in the GLB. */
  groups: z.array(z.string()),
  maxLeanDeg: z.number(),
  /** Steering lock either side, degrees (older rig.json files lack it: a typical 35°). */
  steerLockDeg: z.number().positive().default(35),
});
export type BikeRig = z.infer<typeof BikeRigSchema>;
