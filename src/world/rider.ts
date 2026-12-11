import type { BikeRig } from './rig.ts';

/**
 * J (design 2026-12-11 §4): where his joints go on a bike, relative to the bike's rig points (glTF axes, metres; the
 * bike faces −Z, so +Z is towards the rider's back). Passed to the rider recipe so the numbers live in one place.
 */
export const RIDER_OFFSETS = {
  /** The middle knuckle sits this far from the grip's axis (bar radius plus the palm), and this far outward of its middle. */
  palmAboveGripM: 0.028,
  palmOutM: 0.01,
  /** The seat foam gives this much under him (his lowest point this far below the seat surface). */
  seatSinkM: 0.01,
  /** On a peg the ball of the boot rests on the peg's top, toe tipped down this much. */
  toeDownDeg: 15,
  /** First guess: hips 0.10 m above the seat point (then settled onto the seat surface), and this far behind the grips (a naked-bike riding position)... */
  pelvis: [0, 0.1, 0] as [number, number, number],
  hipToGripM: 0.58,
  /** ...but never more than 0.20 m in front of or 0.06 m behind the seat point. */
  hipRangeM: [-0.2, 0.06] as [number, number],
  /** At a stop the bike leans this far onto J's down (left) foot; bike-motion leans it the same (one number). */
  stopLeanDeg: 8,
  /** With a seat profile: the hips this far in front of the lowest point of the seat's front 60 %. */
  dipAheadM: 0.03,
};

/** The middle of the lowest stretch (within 1 cm of its lowest point) of the seat's front 60 % (the rider's part), as [z, height]; null without a profile. */
export function seatDip(rig: BikeRig): [number, number] | null {
  const p = rig.seatProfile;
  if (!p || p.length < 3) return null;
  const z0 = p[0]![0];
  const z1 = p[p.length - 1]![0];
  const front = p.filter(([z]) => z <= z0 + 0.6 * (z1 - z0));
  const low = Math.min(...front.map(([, y]) => y));
  const flat = front.filter(([, y]) => y <= low + 0.01).map(([z]) => z);
  return [(Math.min(...flat) + Math.max(...flat)) / 2, low];
}

/**
 * Where J's hips go on a bike (glTF), first guess before the recipe settles him onto the seat: with a measured seat
 * profile, just in front of the lowest point of the seat's front (rider) part, so his seat is in the dip and not on the
 * pillion step; without one, at the riding distance behind the grips.
 */
export function pelvisTarget(rig: BikeRig): [number, number, number] {
  const s = rig.points.seat;
  const dip = seatDip(rig);
  if (dip) return [s[0] + RIDER_OFFSETS.pelvis[0], dip[1] + RIDER_OFFSETS.pelvis[1], dip[0] - RIDER_OFFSETS.dipAheadM];
  const grip = (rig.points.gripLeft[2] + rig.points.gripRight[2]) / 2;
  const z = Math.min(s[2] + RIDER_OFFSETS.hipRangeM[1], Math.max(s[2] + RIDER_OFFSETS.hipRangeM[0], grip + RIDER_OFFSETS.hipToGripM));
  return [s[0] + RIDER_OFFSETS.pelvis[0], s[1] + RIDER_OFFSETS.pelvis[1], z];
}

export const RIDE_POSES = ['neutral', 'tuck', 'footdown'] as const;
export type RidePose = (typeof RIDE_POSES)[number];

/** The clip J plays to sit on a bike in a pose: ride-<bike slot>-<pose>. */
export const rideClip = (bikeSlot: string, pose: RidePose) => `ride-${bikeSlot}-${pose}`;

/**
 * J's cornering poses (rider recipe 3): the scene never names them; the renderer blends the riding clip towards the
 * bike's rider style for the side it leans to (src/runtime/evaluate.ts).
 */
export const STYLE_POSES = ['hangoff-right', 'hangoff-left', 'leanout-right', 'leanout-left'] as const;

/**
 * Getting on and off (rider recipe 7): mount-<bike> starts with J standing on the bike's left and ends exactly in
 * ride-<bike>-footdown; dismount-<bike> is the same, backwards. The bike holds J (attach) for the whole clip, standing
 * still at a stop.
 */
export const MOVES = ['mount', 'dismount'] as const;
export type Move = (typeof MOVES)[number];
export const moveClip = (bikeSlot: string, move: Move) => `${move}-${bikeSlot}`;
/** How long getting on or off takes (s). */
export const MOVE_SEC = 2.4;

/** Every clip the rider recipe makes for these installed bikes. */
export function riderClipNames(bikeSlots: string[]): string[] {
  const slots = [...bikeSlots].sort();
  return ['idle', 'walk', 'crouch', ...slots.flatMap((s) => [...RIDE_POSES, ...STYLE_POSES].map((p) => `ride-${s}-${p}`)), ...slots.flatMap((s) => MOVES.map((m) => moveClip(s, m)))];
}

/** What the rider recipe reads (its input JSON). */
export interface RiderInput {
  textures: { bodyColor?: string; bodyNormal?: string; headColor?: string; headNormal?: string };
  /** crouch: Rocketbox's crouch (part 3; optional so older packs and the tests' toy run without it). */
  anims: { idle: string; walk: string; crouch?: string };
  helmet: string;
  boots: string;
  bikes: Record<string, BikeRig>;
  heightM: number;
  paint: { helmet: string; glass: string };
  offsets: typeof RIDER_OFFSETS;
  /** Each installed bike's model.glb, so the recipe can check J's body against the bike (nothing of him inside it). */
  models?: Record<string, string>;
}

/** How well J sits in a riding pose (metres): knuckle to grip target, ball of boot to peg, seat gap, deepest point inside the bike. */
export interface RiderContact {
  palmL: number;
  palmR: number;
  soleL?: number;
  soleR: number;
  seat?: number | null;
  /** Style poses: how far his body's middle sits off the bike's centreline, m (+ right; a rough centre of mass). */
  bodyOffsetM?: number;
  /** The tuck: how many degrees further forward than riding he got before touching the screen or tank. */
  tuckDeg?: number;
  /** At a stop: how far the down boot's lowest point is above the ground. */
  groundL?: number;
  penetration: number | null;
}

/** The recipe refuses a pose past these (metres): the contact check. */
export const CONTACT_LIMITS = { palm: 0.015, sole: 0.02, seat: 0.02, ground: 0.02, penetration: 0.015 } as const;

/** What the rider recipe measured (report.json). */
export interface RiderReport {
  triangles: number;
  heightM: number;
  clips: Record<string, { durationSec: number; strideM?: number }>;
  bones: string[];
  /** Per riding clip (recipe 3). */
  contact?: Record<string, RiderContact>;
  /** Per mount-<bike> clip (recipe 7), checked on every other frame (the dismount is the same frames). */
  moves?: Record<string, MoveCheck>;
}

/** What getting on a bike measured (metres). */
export interface MoveCheck {
  /** Deepest any part of J goes into the bike over the clip. */
  penetration: number;
  /** Lowest the right ankle passes over the seat and tail as his leg swings over (null without a seat under it). */
  seatClearM: number | null;
  /** Most a standing boot is off the ground (or any boot below it). */
  groundM: number;
  /** Where his left foot stands at the start (bike space, x; − is the bike's left). */
  standLeftX: number;
}
