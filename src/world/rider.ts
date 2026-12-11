import type { BikeRig } from './rig.ts';

/**
 * J (design 2026-12-11 §4): where his joints go on a bike, relative to the bike's rig points (glTF axes, metres; the
 * bike faces −Z, so +Z is towards the rider's back). Passed to the rider recipe so the numbers live in one place.
 */
export const RIDER_OFFSETS = {
  wrist: [0, 0.03, 0.06] as [number, number, number],
  ankle: [0, 0.08, 0.06] as [number, number, number],
  pelvis: [0, 0.1, 0.06] as [number, number, number],
};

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
