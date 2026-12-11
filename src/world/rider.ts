import type { BikeRig } from './rig.ts';

/**
 * J (design 2026-12-11 §4): where his joints go on a bike, relative to the bike's rig points (glTF axes, metres; the
 * bike faces −Z, so +Z is towards the rider's back). Passed to the rider recipe so the numbers live in one place.
 */
export const RIDER_OFFSETS = {
  wrist: [0, 0.03, 0.06] as [number, number, number],
  ankle: [0, 0.08, 0.06] as [number, number, number],
  /** Hips 0.10 m above the seat point, and this far behind the grips (a naked-bike riding position)... */
  pelvis: [0, 0.1, 0] as [number, number, number],
  hipToGripM: 0.58,
  /** ...but never more than 0.20 m in front of or 0.06 m behind the seat point. */
  hipRangeM: [-0.2, 0.06] as [number, number],
};

/** Where J's hips go on a bike (glTF): above the seat, at the riding distance behind the grips. */
export function pelvisTarget(rig: BikeRig): [number, number, number] {
  const s = rig.points.seat;
  const grip = (rig.points.gripLeft[2] + rig.points.gripRight[2]) / 2;
  const z = Math.min(s[2] + RIDER_OFFSETS.hipRangeM[1], Math.max(s[2] + RIDER_OFFSETS.hipRangeM[0], grip + RIDER_OFFSETS.hipToGripM));
  return [s[0] + RIDER_OFFSETS.pelvis[0], s[1] + RIDER_OFFSETS.pelvis[1], z];
}

export const RIDE_POSES = ['neutral', 'tuck', 'footdown'] as const;
export type RidePose = (typeof RIDE_POSES)[number];

/** The clip J plays to sit on a bike in a pose: ride-<bike slot>-<pose>. */
export const rideClip = (bikeSlot: string, pose: RidePose) => `ride-${bikeSlot}-${pose}`;

/** Every clip the rider recipe makes for these installed bikes (besides idle and walk). */
export function riderClipNames(bikeSlots: string[]): string[] {
  return ['idle', 'walk', ...[...bikeSlots].sort().flatMap((s) => RIDE_POSES.map((p) => rideClip(s, p)))];
}

/** What the rider recipe reads (its input JSON). */
export interface RiderInput {
  textures: { bodyColor?: string; bodyNormal?: string; headColor?: string; headNormal?: string };
  anims: { idle: string; walk: string };
  helmet: string;
  boots: string;
  bikes: Record<string, BikeRig>;
  heightM: number;
  paint: { helmet: string; glass: string };
  offsets: typeof RIDER_OFFSETS;
}

/** What the rider recipe measured (report.json). */
export interface RiderReport {
  triangles: number;
  heightM: number;
  clips: Record<string, { durationSec: number; strideM?: number }>;
  bones: string[];
}
