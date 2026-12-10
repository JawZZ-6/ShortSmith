/** Shared types of the mechanical part kit (design 2026-12-10 §1-2). Units: metres and degrees, assembly frame. */

export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];

/** A node's rest transform, local to its parent (`MechanismDef.parents`, default the assembly root). */
export interface NodeRest {
  position: V3;
  quaternion: Q4;
  scale?: V3;
}

/** A sprocket (or pulley) a chain wraps, in the assembly frame. The loop lies in the XY plane at the centres' z. */
export interface Sprocket {
  center: V3;
  radiusM: number;
}

/**
 * How a node moves with the crank. Jointed nodes are direct children of the assembly root (or of an identity group such
 * as `cam-chain`), so a solved pose is in the assembly frame.
 */
export type Joint =
  /** Turns about `axis` by crank angle × ratio + phase. */
  | { kind: 'rotate'; node: string; axis: V3; ratio: number; phaseDeg: number }
  /** Slides along `axis` by the crank-slider travel (0 at TDC). */
  | { kind: 'piston'; node: string; axis: V3; strokeM: number; rodM: number }
  /** Origin at the small end: rides with the piston along `slideAxis` and swings about `crankAxis` to reach the crankpin. */
  | { kind: 'conrod'; node: string; crankAxis: V3; slideAxis: V3; strokeM: number; rodM: number }
  /** Opens along `axis` (pointing into the cylinder) inside its window of the 720° cycle. */
  | { kind: 'valve'; node: string; axis: V3; openDeg: number; closeDeg: number; liftM: number }
  /** Tips about `axis` by atan(lift / armM) of the named valve. */
  | { kind: 'rocker'; node: string; axis: V3; valve: string; armM: number }
  /** Shortens along its local `axis` as the named valve opens: scale (lengthM − lift) / lengthM. */
  | { kind: 'spring'; node: string; axis: V3; lengthM: number; valve: string }
  /** Links travel the open loop around `drive` and `driven` at the drive sprocket's rim speed, `spacingM` apart. */
  | { kind: 'chain'; nodes: string[]; drive: Sprocket; driven: Sprocket; spacingM: number };

/** A named moment of the cycle: at crankDeg, then every periodDeg. */
export interface KitEvent {
  name: string;
  crankDeg: number;
  periodDeg: number;
}

/** A pair of parts that must never touch; `check` names the closed-form test used. */
export interface Interference {
  a: string;
  b: string;
  minGapM: number;
  check: 'valve-piston';
}

export interface MechanismDef {
  type: string;
  /** The parameters with defaults applied. */
  params: Record<string, unknown>;
  /** Degrees of crank in one full cycle (720 for a four-stroke). */
  cycleDeg: number;
  rest: Record<string, NodeRest>;
  /** Parent of each node that is not a direct child of the assembly root. */
  parents: Record<string, string>;
  joints: Joint[];
  events: KitEvent[];
  /** Plain-English names for labels. */
  labels: Record<string, string>;
  /** Casings: what cutaways and ghosts act on by default. */
  shells: string[];
  /** Solid parts: a cut shows a filled face. */
  solids: string[];
  interference: Interference[];
  /** For the valve-piston check: each valve's angle from the cylinder axis and the crown-to-valve gap at TDC. */
  /** valveHeadRadiusM: a tilted head's outer edge sits radius × sin(angle) below its centre (the interference check uses it). */
  deck: { valveAngleDeg: Record<string, number>; valveHeadRadiusM: Record<string, number>; clearanceAtTdcM: number };
}
