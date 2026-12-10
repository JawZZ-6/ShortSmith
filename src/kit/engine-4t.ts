import { z } from 'zod';
import { beltLoop, pitchRadius } from './belt.ts';
import type { Joint, MechanismDef, NodeRest, Q4, V3 } from './types.ts';

/**
 * A four-stroke single (design 2026-12-10 §1): air-cooled, SOHC, two valves with rockers, chain-driven cam. Defaults are
 * a typical 150 cc commuter engine. Frame: origin on the crank's main axis, crank axis +Z, cylinder axis +Y, intake on
 * the −X side. Crank angle 0° = piston at TDC at the start of the intake stroke; the crank turns counter-clockwise seen
 * from +Z.
 */
export const Engine4tParams = z
  .strictObject({
    boreMm: z.number().min(30).max(120).default(57.3),
    strokeMm: z.number().min(30).max(120).default(57.8),
    /** Connecting rod, centre to centre. */
    rodMm: z.number().min(60).max(250).default(103),
    compression: z.number().min(6).max(15).default(9.5),
    /** Valve timing in crank degrees around the dead centres. */
    intakeOpenBtdc: z.number().min(-30).max(90).default(10),
    intakeCloseAbdc: z.number().min(-60).max(100).default(40),
    exhaustOpenBbdc: z.number().min(-60).max(100).default(40),
    exhaustCloseAtdc: z.number().min(-30).max(90).default(10),
    liftMm: z.number().min(2).max(15).default(7.5),
    intakeValveMm: z.number().min(10).max(50).default(28),
    exhaustValveMm: z.number().min(10).max(50).default(24),
    /** Ignition advance before the compression TDC. */
    sparkBtdc: z.number().min(0).max(45).default(10),
    camSprocketTeeth: z.number().int().min(10).max(80).default(34),
    crankSprocketTeeth: z.number().int().min(8).max(40).default(17),
    fins: z.number().int().min(0).max(14).default(8),
  })
  .refine((p) => p.rodMm > p.strokeMm, { message: 'the connecting rod must be longer than the stroke', path: ['rodMm'] })
  .refine((p) => p.camSprocketTeeth === 2 * p.crankSprocketTeeth, {
    message: 'the cam sprocket needs twice the teeth of the crank sprocket, so the cam turns at half crank speed',
    path: ['camSprocketTeeth'],
  })
  .refine((p) => p.intakeValveMm + p.exhaustValveMm < p.boreMm * 0.98, {
    message: 'the two valves do not fit in the bore: make them smaller or the bore bigger',
    path: ['intakeValveMm'],
  });
export type Engine4tParams = z.infer<typeof Engine4tParams>;
export type Engine4tParamsInput = z.input<typeof Engine4tParams>;

const mm = (v: number) => v / 1000;
const rad = (d: number) => (d * Math.PI) / 180;
const qz = (deg: number): Q4 => [0, 0, Math.sin(rad(deg) / 2), Math.cos(rad(deg) / 2)];
const ID: Q4 = [0, 0, 0, 1];
const at = (position: V3, quaternion: Q4 = ID): NodeRest => ({ position, quaternion });

/** Cam chain pitch (a 25H chain). */
export const CHAIN_PITCH_M = 0.00635;
/** Valves lean this far from the cylinder axis. */
export const VALVE_ANGLE_DEG = 20;

/** Key heights and positions of the layout, shared by the definition and the three.js and Blender builders. */
export function engine4tLayout(p: Engine4tParams) {
  const bore = mm(p.boreMm);
  const stroke = mm(p.strokeMm);
  const r = stroke / 2;
  const rod = mm(p.rodMm);
  const pinTdc = rod + r;
  const compressionHeight = 0.45 * bore;
  const crownTdc = pinTdc + compressionHeight;
  /** The clearance volume as a height over the bore: swept / (CR − 1) / bore area = stroke / (CR − 1). */
  const clearance = stroke / (p.compression - 1);
  const deck = crownTdc + clearance;
  const cylinderBase = rod - r - 0.25 * bore; // just under the skirt at BDC
  const valveX = 0.24 * bore;
  const stemLen = 0.085 * (bore / 0.0573);
  const lean = rad(VALVE_ANGLE_DEG);
  /** The camshaft sits between the rockers, whose pivots are level with the valve tips. */
  const camY = deck + 0.92 * stemLen * Math.cos(lean);
  const camBaseR = 0.24 * bore;
  const headTop = camY + camBaseR + 0.012;
  const up = { intake: [-Math.sin(lean), Math.cos(lean), 0] as V3, exhaust: [Math.sin(lean), Math.cos(lean), 0] as V3 };
  const chainZ = -(bore / 2 + 0.015);
  const crankSprocketR = pitchRadius(p.crankSprocketTeeth, CHAIN_PITCH_M);
  const camSprocketR = pitchRadius(p.camSprocketTeeth, CHAIN_PITCH_M);
  return { bore, stroke, r, rod, pinTdc, compressionHeight, crownTdc, clearance, deck, cylinderBase, headTop, camY, camBaseR, valveX, stemLen, up, chainZ, crankSprocketR, camSprocketR };
}
export type Engine4tLayout = ReturnType<typeof engine4tLayout>;

const LABELS: Record<string, string> = {
  crankcase: 'Crankcase',
  crankshaft: 'Crankshaft',
  crankpin: 'Crankpin',
  'crank-sprocket': 'Crank sprocket',
  conrod: 'Connecting rod',
  piston: 'Piston',
  'piston-pin': 'Piston pin',
  'ring-top': 'Top compression ring',
  'ring-second': 'Second compression ring',
  'ring-oil': 'Oil ring',
  cylinder: 'Cylinder',
  head: 'Cylinder head',
  'valve-cover': 'Valve cover',
  'intake-valve': 'Intake valve',
  'exhaust-valve': 'Exhaust valve',
  'intake-retainer': 'Spring retainer',
  'exhaust-retainer': 'Spring retainer',
  'intake-spring': 'Valve spring',
  'exhaust-spring': 'Valve spring',
  'intake-rocker': 'Rocker arm',
  'exhaust-rocker': 'Rocker arm',
  camshaft: 'Camshaft',
  'cam-sprocket': 'Cam sprocket',
  'cam-chain': 'Cam chain',
  'spark-plug': 'Spark plug',
};

export function engine4tMechanism(input: Engine4tParamsInput): MechanismDef {
  const p = Engine4tParams.parse(input);
  const L = engine4tLayout(p);
  const lift = mm(p.liftMm);
  const rest: Record<string, NodeRest> = {};
  const parents: Record<string, string> = {};
  const joints: Joint[] = [];

  rest.crankcase = at([0, 0, 0]);
  rest.crankshaft = at([0, 0, 0]);
  rest.crankpin = at([0, L.r, 0]);
  parents.crankpin = 'crankshaft';
  rest['crank-sprocket'] = at([0, 0, L.chainZ]);
  parents['crank-sprocket'] = 'crankshaft';
  joints.push({ kind: 'rotate', node: 'crankshaft', axis: [0, 0, 1], ratio: 1, phaseDeg: 0 });

  rest.piston = at([0, L.pinTdc, 0]);
  rest['piston-pin'] = at([0, 0, 0]);
  rest['ring-top'] = at([0, L.compressionHeight - 0.18 * L.compressionHeight, 0]);
  rest['ring-second'] = at([0, L.compressionHeight - 0.32 * L.compressionHeight, 0]);
  rest['ring-oil'] = at([0, L.compressionHeight - 0.48 * L.compressionHeight, 0]);
  for (const n of ['piston-pin', 'ring-top', 'ring-second', 'ring-oil']) parents[n] = 'piston';
  joints.push({ kind: 'piston', node: 'piston', axis: [0, -1, 0], strokeM: L.stroke, rodM: L.rod });
  rest.conrod = at([0, L.pinTdc, 0]);
  joints.push({ kind: 'conrod', node: 'conrod', crankAxis: [0, 0, 1], slideAxis: [0, -1, 0], strokeM: L.stroke, rodM: L.rod });

  rest.cylinder = at([0, L.cylinderBase, 0]);
  rest.head = at([0, L.deck, 0]);
  rest['valve-cover'] = at([0, L.headTop, 0]);
  rest['spark-plug'] = at([0, L.deck, L.bore * 0.32], [Math.sin(rad(-25) / 2), 0, 0, Math.cos(rad(-25) / 2)]);

  // Valves: origin at the centre of the valve face, local +Y up the stem.
  const T = 720;
  const windows = {
    intake: { open: -p.intakeOpenBtdc, close: 180 + p.intakeCloseAbdc },
    exhaust: { open: 540 - p.exhaustOpenBbdc, close: T + p.exhaustCloseAtdc },
  };
  for (const side of ['intake', 'exhaust'] as const) {
    const sign = side === 'intake' ? -1 : 1;
    const up = L.up[side];
    const face: V3 = [sign * L.valveX, L.deck, 0];
    const q = qz(sign * -VALVE_ANGLE_DEG);
    const valve = `${side}-valve`;
    rest[valve] = at(face, q);
    joints.push({ kind: 'valve', node: valve, axis: [-up[0], -up[1], 0], openDeg: windows[side].open, closeDeg: windows[side].close, liftM: lift });
    rest[`${side}-retainer`] = at([0, 0.88 * L.stemLen, 0]);
    parents[`${side}-retainer`] = valve;
    const seat = 0.45 * L.stemLen;
    const springLen = 0.88 * L.stemLen - seat;
    rest[`${side}-spring`] = at([face[0] + up[0] * seat, face[1] + up[1] * seat, 0], q);
    joints.push({ kind: 'spring', node: `${side}-spring`, axis: [0, 1, 0], lengthM: springLen, valve });
    // Rocker: pivots beside the camshaft; its outer end presses the valve tip.
    const tip: V3 = [face[0] + up[0] * L.stemLen, face[1] + up[1] * L.stemLen, 0];
    const pivot: V3 = [sign * 0.42 * L.bore, L.camY + 0.1 * L.bore, 0];
    rest[`${side}-rocker`] = at(pivot);
    const armM = Math.hypot(tip[0] - pivot[0], tip[1] - pivot[1]);
    joints.push({ kind: 'rocker', node: `${side}-rocker`, axis: [0, 0, side === 'intake' ? 1 : -1], valve, armM });
  }

  rest.camshaft = at([0, L.camY, 0]);
  rest['cam-sprocket'] = at([0, 0, L.chainZ]);
  parents['cam-sprocket'] = 'camshaft';
  joints.push({ kind: 'rotate', node: 'camshaft', axis: [0, 0, 1], ratio: p.crankSprocketTeeth / p.camSprocketTeeth, phaseDeg: 0 });

  const drive = { center: [0, 0, L.chainZ] as V3, radiusM: L.crankSprocketR };
  const driven = { center: [0, L.camY, L.chainZ] as V3, radiusM: L.camSprocketR };
  const loop = beltLoop(drive, driven);
  const count = Math.round(loop.length / CHAIN_PITCH_M);
  const spacingM = loop.length / count;
  rest['cam-chain'] = at([0, 0, 0]);
  const links: string[] = [];
  for (let i = 0; i < count; i++) {
    const name = `chain-link-${String(i).padStart(3, '0')}`;
    const b = loop.at(i * spacingM);
    rest[name] = at([b.x, b.y, L.chainZ], qz((b.angle * 180) / Math.PI));
    parents[name] = 'cam-chain';
    links.push(name);
  }
  joints.push({ kind: 'chain', nodes: links, drive, driven, spacingM });

  const labels: Record<string, string> = { ...LABELS };
  for (const l of links) labels[l] = 'Cam chain';

  return {
    type: 'engine-4t-single',
    params: p,
    cycleDeg: T,
    rest,
    parents,
    joints,
    events: [
      { name: 'tdc', crankDeg: 0, periodDeg: 360 },
      { name: 'bdc', crankDeg: 180, periodDeg: 360 },
      { name: 'intake-stroke', crankDeg: 0, periodDeg: T },
      { name: 'compression-stroke', crankDeg: 180, periodDeg: T },
      { name: 'power-stroke', crankDeg: 360, periodDeg: T },
      { name: 'exhaust-stroke', crankDeg: 540, periodDeg: T },
      { name: 'intake-open', crankDeg: (windows.intake.open + T) % T, periodDeg: T },
      { name: 'intake-close', crankDeg: windows.intake.close % T, periodDeg: T },
      { name: 'exhaust-open', crankDeg: windows.exhaust.open % T, periodDeg: T },
      { name: 'exhaust-close', crankDeg: windows.exhaust.close % T, periodDeg: T },
      { name: 'spark', crankDeg: 360 - p.sparkBtdc, periodDeg: T },
    ],
    labels,
    shells: ['crankcase', 'cylinder', 'head', 'valve-cover'],
    solids: Object.keys(rest).filter((n) => !['crankcase', 'cylinder', 'head', 'valve-cover', 'cam-chain'].includes(n)),
    interference: [
      { a: 'intake-valve', b: 'piston', minGapM: 0.001, check: 'valve-piston' },
      { a: 'exhaust-valve', b: 'piston', minGapM: 0.001, check: 'valve-piston' },
    ],
    deck: {
      valveAngleDeg: { 'intake-valve': VALVE_ANGLE_DEG, 'exhaust-valve': VALVE_ANGLE_DEG },
      valveHeadRadiusM: { 'intake-valve': mm(p.intakeValveMm) / 2, 'exhaust-valve': mm(p.exhaustValveMm) / 2 },
      clearanceAtTdcM: L.clearance,
    },
  };
}
