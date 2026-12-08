import { z } from 'zod';

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
const nonNegTime = z.number().finite().min(0);

/** One rigid body: an object of the scene simulated by Rapier (craft addendum §1). */
export const BodySchema = z.strictObject({
  object: z.string().min(1),
  /** dynamic: simulated; fixed: never moves; kinematic: follows the object's own motion and pushes dynamic bodies. */
  type: z.enum(['dynamic', 'fixed', 'kinematic']),
  /** auto: a box from the asset's measured size × scale. */
  collider: z.enum(['auto', 'box', 'sphere', 'capsule', 'cylinder']).default('auto'),
  /** Full collider size in metres ([w, h, d]; a number for a sphere's diameter or a cube). Overrides the asset size. */
  size: z.union([z.number().positive(), z.tuple([z.number().positive(), z.number().positive(), z.number().positive()])]).optional(),
  mass: z.number().positive().optional(),
  restitution: z.number().min(0).max(1).default(0.3),
  friction: z.number().min(0).max(5).default(0.6),
  velocity: Vec3.optional(),
  /** Radians per second. */
  angularVelocity: Vec3.optional(),
  /** Impulses (N·s) at given times; point is an offset from the body's origin, in world axes. */
  impulses: z.array(z.strictObject({ at: nonNegTime, impulse: Vec3, point: Vec3.optional() })).default([]),
  /** The body holds still until this time. */
  start: nonNegTime.default(0),
});
export type Body = z.infer<typeof BodySchema>;

export const PhysicsSchema = z.strictObject({
  gravity: Vec3.default([0, -9.81, 0]),
  /** An endless static floor whose top is at y; null for none. */
  ground: z
    .strictObject({ y: z.number().finite().default(0), friction: z.number().min(0).default(0.8), restitution: z.number().min(0).max(1).default(0.2) })
    .nullable()
    .default({ y: 0, friction: 0.8, restitution: 0.2 }),
  /** Simulation steps per video frame. */
  substeps: z.number().int().min(1).max(16).default(4),
  /** Bodies below this height are reported as fallen out of the world and frozen. */
  killY: z.number().finite().default(-20),
  bodies: z.array(BodySchema).min(1, 'physics needs at least one body'),
});
export type Physics = z.infer<typeof PhysicsSchema>;
