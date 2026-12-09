/**
 * Procedural rigged characters (craft addendum §6): a Mixamo-named skeleton in T-pose, a puppet body (rigid parts, one
 * skinned mesh, vertex colours) in a human, cartoon or alien style, and procedural clips: Idle, Walk, Run, Jump, Wave and
 * the acting clips Talk, Point, Nod, Sniff, Eat, PickUp, Float and LookAround. Built in the bakery page.
 *
 * Conventions: metres, Y up, the character faces -Z, so its left side is -X. Bone names are the ones three.js gives a
 * Mixamo rig after loading ("mixamorigHips"), so clips retarget between these characters and Mixamo downloads.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const RIG_PREFIX = 'mixamorig';

export type CharacterStyle = 'human' | 'cartoon' | 'alien';

export interface CharacterParams {
  heightM?: number;
  seed?: number;
  build?: 'slim' | 'average' | 'stocky';
  /** human: everyday proportions; cartoon: big head, big eyes, mitten hands; alien: huge cranium, almond eyes, antennae. */
  style?: CharacterStyle;
  /** Alien only: antennae on the head (default true). */
  antennae?: boolean;
  /** hair is the antenna tips' colour on an alien; eyes the iris (human, cartoon) or the whole eye (alien). */
  palette?: Partial<Record<'skin' | 'hair' | 'shirt' | 'pants' | 'shoes' | 'eyes', string>>;
}

export interface ClipInfo {
  durationSec: number;
  strideM?: number;
}

export interface CharacterInfo {
  rig: 'mixamo';
  bones: string[];
  clips: Record<string, ClipInfo>;
}

/** [name, parent, rest position in metres for a 1.75 m character]. Right-side bones mirror the left ones. */
const BONES: [string, string | null, [number, number, number]][] = [
  ['Hips', null, [0, 0.95, 0]],
  ['Spine', 'Hips', [0, 1.05, 0]],
  ['Spine1', 'Spine', [0, 1.17, 0]],
  ['Spine2', 'Spine1', [0, 1.29, 0]],
  ['Neck', 'Spine2', [0, 1.47, 0]],
  ['Head', 'Neck', [0, 1.55, 0]],
  ['HeadTop_End', 'Head', [0, 1.75, 0]],
  ['LeftShoulder', 'Spine2', [-0.05, 1.42, 0]],
  ['LeftArm', 'LeftShoulder', [-0.18, 1.42, 0]],
  ['LeftForeArm', 'LeftArm', [-0.46, 1.42, 0]],
  ['LeftHand', 'LeftForeArm', [-0.71, 1.42, 0]],
  ['LeftUpLeg', 'Hips', [-0.095, 0.92, 0]],
  ['LeftLeg', 'LeftUpLeg', [-0.095, 0.5, 0]],
  ['LeftFoot', 'LeftLeg', [-0.095, 0.085, 0]],
  ['LeftToeBase', 'LeftFoot', [-0.095, 0.02, -0.12]],
  ['LeftToe_End', 'LeftToeBase', [-0.095, 0.02, -0.2]],
];

function boneTable(): [string, string | null, [number, number, number]][] {
  const out = [...BONES];
  for (const [name, parent, [x, y, z]] of BONES) {
    if (!name.startsWith('Left')) continue;
    out.push([name.replace('Left', 'Right'), parent?.replace('Left', 'Right') ?? null, [-x, y, z]]);
  }
  return out;
}

const SKIN = ['#f1c7a5', '#e0ac85', '#c68863', '#9a6544', '#6e4630', '#4a2f22'];
const HAIR = ['#1f1a17', '#3b2a20', '#6b4a2e', '#a77a45', '#d8b36a', '#7d2f1d', '#8d8d8d'];
const SHIRT = ['#e4572e', '#2e86ab', '#f3a712', '#1fa39a', '#7a4ec7', '#d64161', '#3a7d44', '#f5f0e6'];
const PANTS = ['#29335c', '#3d3d3d', '#5a4632', '#2c4a3a', '#1c2541', '#6b6b6b'];
const SHOES = ['#f2f2f2', '#222222', '#8b5a2b', '#c0392b', '#2d6cdf'];
const ALIEN_SKIN = ['#8fd18b', '#7cc6b8', '#b9a6e8', '#9fc3e6', '#c7d97a', '#e3a6c8'];
const ALIEN_SUIT = ['#5b3a78', '#2f6f73', '#3b4a8c', '#7a2e4a', '#d9d9e0', '#2b2b38'];
const ACCENT = ['#ffd24a', '#59f0ff', '#ff6fb5', '#9dff6a'];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const deg = THREE.MathUtils.degToRad;
const qx = (a: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), deg(a));
const qy = (a: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), deg(a));
const qz = (a: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), deg(a));
/** q1 · q2 · …: the last one is applied first. */
const mul = (...qs: THREE.Quaternion[]) => qs.reduce((acc, q) => acc.multiply(q), new THREE.Quaternion());

/** A pose: bone rotations (degrees-based quaternions) plus a hip offset. Unlisted bones stay at rest. */
interface Pose {
  rot: Record<string, THREE.Quaternion>;
  hip: [number, number, number];
}

/** Arm, leg and torso angles in degrees, turned into bone rotations. */
interface Angles {
  /** Arm lowered from the T-pose (90 = hanging), swung forward, elbow bent. */
  armL: [number, number, number];
  armR: [number, number, number];
  /** Thigh forward, knee bent back, foot extra pitch. */
  legL: [number, number, number];
  legR: [number, number, number];
  hipYaw?: number;
  hipRoll?: number;
  lean?: number;
  chestYaw?: number;
  headYaw?: number;
  headPitch?: number;
  /** Right forearm raised about its own Z instead of the elbow bend (waving). */
  waveR?: number;
}

function anglesToPose(a: Angles, hip: [number, number, number] = [0, 0, 0]): Pose {
  const rot: Record<string, THREE.Quaternion> = {};
  const [lL, sL, eL] = a.armL;
  const [lR, sR, eR] = a.armR;
  rot.LeftArm = mul(qx(sL), qz(lL));
  rot.RightArm = mul(qx(sR), qz(-lR));
  rot.LeftForeArm = qy(-eL);
  rot.RightForeArm = a.waveR !== undefined ? qz(a.waveR) : qy(eR);
  for (const [side, [th, kn, ft]] of [['Left', a.legL], ['Right', a.legR]] as const) {
    rot[`${side}UpLeg`] = qx(th);
    rot[`${side}Leg`] = qx(-kn);
    // Keep the sole level with the ground, plus any extra pitch.
    rot[`${side}Foot`] = qx(-(th - kn) + ft);
  }
  rot.Hips = mul(qy(a.hipYaw ?? 0), qz(a.hipRoll ?? 0));
  rot.Spine = qx(-(a.lean ?? 0) * 0.5);
  rot.Spine1 = qx(-(a.lean ?? 0) * 0.3);
  rot.Spine2 = mul(qy(a.chestYaw ?? 0), qx(-(a.lean ?? 0) * 0.2));
  rot.Head = mul(qy(a.headYaw ?? 0), qx(-(a.headPitch ?? 0)));
  return { rot, hip };
}

interface Rig {
  root: THREE.Group;
  bones: Map<string, THREE.Bone>;
  rest: Map<string, THREE.Vector3>;
  markers: Record<'Left' | 'Right', THREE.Object3D[]>;
  k: number;
}

function applyPose(rig: Rig, pose: Pose): void {
  for (const [name, bone] of rig.bones) {
    bone.quaternion.copy(pose.rot[name] ?? new THREE.Quaternion());
    bone.position.copy(rig.rest.get(name)!);
  }
  const hips = rig.bones.get('Hips')!;
  hips.position.add(new THREE.Vector3(...pose.hip));
  rig.root.updateMatrixWorld(true);
}

/** World height of the lowest point of each sole in the current pose. */
function soles(rig: Rig): Record<'Left' | 'Right', number> {
  const v = new THREE.Vector3();
  const low = (ms: THREE.Object3D[]) => Math.min(...ms.map((m) => m.getWorldPosition(v).y));
  return { Left: low(rig.markers.Left), Right: low(rig.markers.Right) };
}

/** Moves the hips down or up so the lowest sole touches the ground, plus `lift`. */
function grounded(rig: Rig, a: Angles, hipXZ: [number, number] = [0, 0], lift = 0): Pose {
  const pose = anglesToPose(a, [hipXZ[0], 0, hipXZ[1]]);
  applyPose(rig, pose);
  const s = soles(rig);
  pose.hip[1] = -Math.min(s.Left, s.Right) + lift;
  return pose;
}

function buildRig(k: number): Rig {
  const table = boneTable();
  const bones = new Map<string, THREE.Bone>();
  const rest = new Map<string, THREE.Vector3>();
  const world = new Map<string, THREE.Vector3>();
  for (const [name, parent, p] of table) {
    const b = new THREE.Bone();
    b.name = RIG_PREFIX + name;
    bones.set(name, b);
    const w = new THREE.Vector3(...p).multiplyScalar(k);
    world.set(name, w);
    const local = parent ? w.clone().sub(world.get(parent)!) : w.clone();
    rest.set(name, local);
    b.position.copy(local);
    if (parent) bones.get(parent)!.add(b);
  }
  const root = new THREE.Group();
  root.name = 'character';
  root.add(bones.get('Hips')!);
  const markers = { Left: [] as THREE.Object3D[], Right: [] as THREE.Object3D[] };
  for (const side of ['Left', 'Right'] as const) {
    const heel = new THREE.Object3D();
    heel.position.set(0, -0.085 * k, 0.06 * k);
    bones.get(`${side}Foot`)!.add(heel);
    const ball = new THREE.Object3D();
    ball.position.set(0, -0.02 * k, 0);
    bones.get(`${side}ToeBase`)!.add(ball);
    const tip = new THREE.Object3D();
    tip.position.set(0, -0.02 * k, 0);
    bones.get(`${side}Toe_End`)!.add(tip);
    markers[side].push(heel, ball, tip);
  }
  root.updateMatrixWorld(true);
  return { root, bones, rest, markers, k };
}

// ---------------------------------------------------------------------------------------------------------------
// Body

function partGeometry(geo: THREE.BufferGeometry, matrix: THREE.Matrix4, boneIndex: number, color: THREE.Color): THREE.BufferGeometry {
  const g = (geo.index ? geo : geo).clone();
  g.applyMatrix4(matrix);
  for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
  const n = g.attributes.position.count;
  const colors = new Float32Array(n * 3);
  const idx = new Uint16Array(n * 4);
  const wts = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    colors.set([color.r, color.g, color.b], i * 3);
    idx[i * 4] = boneIndex;
    wts[i * 4] = 1;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(wts, 4));
  return g;
}

const SPHERE = new THREE.SphereGeometry(1, 20, 14);
const HEMI = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);

function ellipsoid(c: THREE.Vector3, r: [number, number, number]): [THREE.BufferGeometry, THREE.Matrix4] {
  return [SPHERE, new THREE.Matrix4().compose(c, new THREE.Quaternion(), new THREE.Vector3(...r))];
}

function capsule(a: THREE.Vector3, b: THREE.Vector3, r: number): [THREE.BufferGeometry, THREE.Matrix4] {
  const len = a.distanceTo(b);
  const geo = new THREE.CapsuleGeometry(r, Math.max(0.001, len - r * 0.6), 6, 14);
  const dir = b.clone().sub(a).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  return [geo, new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1))];
}

function box(c: THREE.Vector3, s: [number, number, number]): [THREE.BufferGeometry, THREE.Matrix4] {
  return [new THREE.BoxGeometry(...s), new THREE.Matrix4().compose(c, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1))];
}

/** One cross-section of a swept surface: centre, half-width and half-depth, bone weights and colour. */
interface Ring {
  c: THREE.Vector3;
  rx: number;
  rz: number;
  w: [string, number][];
  color: THREE.Color;
  /** Superellipse exponent of the cross-section: 2 is an ellipse, higher is boxier (hips, chest). */
  n?: number;
}

/**
 * A smooth surface swept through rings (elliptical cross-sections), skinned with per-ring bone weights so it bends at the
 * joints instead of splitting into separate parts. Ends are closed with rounded caps.
 */
function sweep(rings: Ring[], names: string[], seg = 20): THREE.BufferGeometry {
  // Rounded caps: extra rings shrinking along the axis at both ends.
  const capped: (Ring & { tilt: number })[] = [];
  const axis = (i: number) => rings[Math.min(rings.length - 1, i + 1)].c.clone().sub(rings[Math.max(0, i - 1)].c).normalize();
  const cap = (r: Ring, dir: THREE.Vector3, sign: number, out: (Ring & { tilt: number })[]) => {
    const steps = 4;
    const depth = Math.min(r.rx, r.rz) * 0.9;
    for (let k = 1; k <= steps; k++) {
      const phi = (k / steps) * (Math.PI / 2);
      out.push({ ...r, c: r.c.clone().addScaledVector(dir, sign * depth * Math.sin(phi)), rx: r.rx * Math.cos(phi), rz: r.rz * Math.cos(phi), tilt: sign * phi });
    }
  };
  const start: (Ring & { tilt: number })[] = [];
  cap(rings[0], axis(0), -1, start);
  capped.push(...start.reverse(), ...rings.map((r) => ({ ...r, tilt: 0 })));
  cap(rings[rings.length - 1], axis(rings.length - 1), 1, capped);

  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const si: number[] = [];
  const sw: number[] = [];
  const index: number[] = [];
  const t = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const [i, r] of capped.entries()) {
    const a = capped[Math.max(0, i - 1)].c;
    const b = capped[Math.min(capped.length - 1, i + 1)].c;
    t.copy(b).sub(a);
    if (t.lengthSq() < 1e-12) t.set(0, 1, 0);
    t.normalize();
    // Width runs along world X for upright parts and along world Z for limbs that lie along X.
    const ref = Math.abs(t.x) > 0.8 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    side.copy(ref).addScaledVector(t, -ref.dot(t)).normalize();
    up.crossVectors(t, side).normalize();
    const w = [...r.w].sort((x, y) => y[1] - x[1]).slice(0, 4);
    const total = w.reduce((s0, x) => s0 + x[1], 0) || 1;
    for (let j = 0; j <= seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      const e = r.n ?? 2;
      const c0 = Math.cos(th);
      const s0 = Math.sin(th);
      const cx = Math.sign(c0) * Math.abs(c0) ** (2 / e);
      const cz = Math.sign(s0) * Math.abs(s0) ** (2 / e);
      p.copy(r.c).addScaledVector(side, cx * r.rx).addScaledVector(up, cz * r.rz);
      // The superellipse's gradient is the outward normal.
      const gx = Math.sign(cx) * Math.abs(cx) ** (e - 1) / Math.max(1e-6, r.rx);
      const gz = Math.sign(cz) * Math.abs(cz) ** (e - 1) / Math.max(1e-6, r.rz);
      n.copy(side).multiplyScalar(gx).addScaledVector(up, gz);
      if (n.lengthSq() < 1e-12) n.copy(side);
      n.normalize();
      n.multiplyScalar(Math.cos(r.tilt)).addScaledVector(t, Math.sin(r.tilt)).normalize();
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      uv.push(j / seg, i / (capped.length - 1));
      col.push(r.color.r, r.color.g, r.color.b);
      for (let q = 0; q < 4; q++) {
        si.push(q < w.length ? names.indexOf(w[q][0]) : 0);
        sw.push(q < w.length ? w[q][1] / total : 0);
      }
    }
  }
  for (let i = 0; i < capped.length - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a0 = i * (seg + 1) + j;
      const b0 = a0 + seg + 1;
      // Counter-clockwise seen from outside (t × angle-tangent points inward, so the order is reversed).
      index.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(index);
  return g;
}

/** Weights that blend between bones placed at increasing positions u along a part (linear between neighbours). */
function blend(u: number, stops: [string, number][]): [string, number][] {
  if (u <= stops[0][1]) return [[stops[0][0], 1]];
  for (let i = 0; i < stops.length - 1; i++) {
    const [b0, u0] = stops[i];
    const [b1, u1] = stops[i + 1];
    if (u <= u1) {
      const x = smoothstep01((u - u0) / (u1 - u0));
      return [[b0, 1 - x], [b1, x]];
    }
  }
  return [[stops[stops.length - 1][0], 1]];
}
const smoothstep01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

type Colors = Record<'skin' | 'hair' | 'shirt' | 'pants' | 'shoes' | 'eyes' | 'white' | 'dark', THREE.Color>;

/** Head shape per style, at k = 1: centre, radii, and face sizes. */
const HEADS: Record<CharacterStyle, { c: [number, number, number]; r: [number, number, number]; eye: number; hand: number }> = {
  human: { c: [0, 1.645, -0.005], r: [0.093, 0.113, 0.103], eye: 1, hand: 1 },
  cartoon: { c: [0, 1.74, -0.01], r: [0.19, 0.2, 0.18], eye: 2.3, hand: 1.45 },
  alien: { c: [0, 1.74, 0], r: [0.165, 0.19, 0.17], eye: 1, hand: 1.1 },
};

function rotZ(c: THREE.Vector3, r: [number, number, number], angle: number): [THREE.BufferGeometry, THREE.Matrix4] {
  return [SPHERE, new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle), new THREE.Vector3(...r))];
}

function buildBody(rig: Rig, w: number, colors: Colors, style: CharacterStyle, antennae: boolean): THREE.BufferGeometry {
  const k = rig.k;
  const names = [...rig.bones.keys()];
  const at = (name: string) => rig.bones.get(name)!.getWorldPosition(new THREE.Vector3());
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x * k, y * k, z * k);
  const parts: THREE.BufferGeometry[] = [];
  const add = ([geo, m]: [THREE.BufferGeometry, THREE.Matrix4], bone: string, color: THREE.Color) =>
    parts.push(partGeometry(geo, m, names.indexOf(bone), color));
  const W = w * k;

  // One smooth torso from the hips to the base of the neck: [height, half-width, half-depth, colour]. Two rings at the same
  // height make a crisp waistline between trousers and shirt.
  const spine: [string, number][] = [['Hips', 0.97], ['Spine', 1.06], ['Spine1', 1.17], ['Spine2', 1.3]];
  const torso: [number, number, number, THREE.Color][] = [
    [0.8, 0.14, 0.092, colors.pants],
    [0.86, 0.165, 0.11, colors.pants],
    [0.93, 0.17, 0.113, colors.pants],
    [1.0, 0.16, 0.108, colors.pants],
    [1.035, 0.15, 0.1, colors.pants],
    [1.035, 0.15, 0.1, colors.shirt],
    [1.11, 0.146, 0.098, colors.shirt],
    [1.21, 0.162, 0.104, colors.shirt],
    [1.31, 0.184, 0.112, colors.shirt],
    [1.385, 0.186, 0.108, colors.shirt],
    [1.44, 0.15, 0.088, colors.shirt],
    [1.475, 0.075, 0.062, colors.shirt],
  ];
  // Boxier at the hips and chest, rounder at the waist and shoulders.
  const box3 = (y: number) => (y < 1.0 ? 2.8 : y < 1.15 ? THREE.MathUtils.lerp(2.8, 2.3, (y - 1.0) / 0.15) : y < 1.4 ? 2.4 : 2.0);
  parts.push(sweep(torso.map(([y, rx, rz, color]) => ({ c: V(0, y, 0), rx: rx * W, rz: rz * W, w: blend(y, spine), color, n: box3(y) })), names, 28));
  const neckR = (style === 'alien' ? 0.034 : 0.046) * k;
  parts.push(
    sweep(
      [1.42, 1.48, 1.54, 1.6].map((y) => ({ c: V(0, y, 0), rx: neckR, rz: neckR, w: blend(y, [['Spine2', 1.44], ['Neck', 1.5], ['Head', 1.57]]), color: colors.skin })),
      names,
      14,
    ),
  );
  const h = HEADS[style];
  const hc = V(...h.c);
  const hr: [number, number, number] = [h.r[0] * k, h.r[1] * k, h.r[2] * k];
  /** A point on the head's surface in direction (x, y, z) (normalized), pushed out by `out` metres. */
  const onHead = (x: number, y: number, z: number, out = 0) => {
    const d = new THREE.Vector3(x, y, z).normalize();
    return hc.clone().add(new THREE.Vector3(d.x * (hr[0] + out), d.y * (hr[1] + out), d.z * (hr[2] + out)));
  };
  if (style === 'alien') {
    // A big cranium over a narrow chin.
    add(ellipsoid(hc, hr), 'Head', colors.skin);
    add(ellipsoid(hc.clone().add(V(0, -0.12, -0.04)), [0.085 * k, 0.09 * k, 0.1 * k]), 'Head', colors.skin);
    // Large almond eyes, tilted up at the outer corners.
    for (const sx of [-1, 1]) add(rotZ(onHead(0.44 * sx, -0.14, -1, -0.006), [0.064 * k, 0.034 * k, 0.03 * k], -0.42 * sx), 'Head', colors.eyes);
    // A catch-light in each eye, so they read as glossy and alive rather than holes.
    for (const sx of [-1, 1]) add(ellipsoid(onHead(0.4 * sx, -0.06, -1, 0.02), [0.011 * k, 0.008 * k, 0.004 * k]), 'Head', colors.white);
    add(ellipsoid(hc.clone().add(V(0, -0.165, -0.125)), [0.022 * k, 0.005 * k, 0.01 * k]), 'Head', colors.dark);
    if (antennae) {
      for (const sx of [-1, 1]) {
        const base = onHead(0.35 * sx, 0.9, 0.05, -0.01);
        const tip = base.clone().add(V(0.07 * sx, 0.16, 0.02));
        add(capsule(base, tip, 0.008 * k), 'Head', colors.skin);
        add(ellipsoid(tip, [0.022 * k, 0.022 * k, 0.022 * k]), 'Head', colors.hair);
      }
    }
  } else {
    add(ellipsoid(hc, hr), 'Head', colors.skin);
    const hair = new THREE.Matrix4().compose(hc.clone().add(V(0, 0.02 * (hr[1] / (0.113 * k)), 0.013)), new THREE.Quaternion(), new THREE.Vector3(hr[0] * 1.07, hr[1] * 0.98, hr[2] * 1.07));
    parts.push(partGeometry(HEMI, hair, names.indexOf('Head'), colors.hair));
    add(ellipsoid(onHead(0, -0.15, -1, 0.004), [0.016 * k * (style === 'cartoon' ? 1.4 : 1), 0.02 * k, 0.018 * k]), 'Head', colors.skin);
    // Eyes: a white, an iris and a highlight-free pupil, so the gaze reads at a distance.
    const e = h.eye;
    for (const sx of [-1, 1]) {
      const white = onHead(0.36 * sx, 0.18, -1, -0.004 * e);
      add(ellipsoid(white, [0.017 * k * e, 0.019 * k * e, 0.008 * k * e]), 'Head', colors.white);
      add(ellipsoid(white.clone().add(V(0, -0.002 * e, -0.006 * e)), [0.0105 * k * e, 0.0115 * k * e, 0.005 * k * e]), 'Head', colors.eyes);
      add(ellipsoid(white.clone().add(V(0, -0.002 * e, -0.0095 * e)), [0.006 * k * e, 0.0065 * k * e, 0.003 * k * e]), 'Head', colors.dark);
    }
    // A small mouth.
    add(ellipsoid(onHead(0, -0.48, -1, -0.002), [0.024 * k * (style === 'cartoon' ? 1.5 : 1), 0.005 * k, 0.006 * k]), 'Head', colors.dark);
  }

  for (const side of ['Left', 'Right'] as const) {
    const sx = side === 'Left' ? -1 : 1;
    // Arm: one tube from inside the shoulder to the wrist, sleeve to just above the elbow, bending at the elbow.
    const sh = at(`${side}Arm`);
    const el = at(`${side}ForeArm`);
    const wr = at(`${side}Hand`);
    const upper = el.distanceTo(sh);
    const fore = wr.distanceTo(el);
    const dir = el.clone().sub(sh).normalize();
    const alongArm = (d: number) => sh.clone().addScaledVector(dir, d);
    const armStops: [string, number][] = [[`${side}Shoulder`, -0.06 * k], [`${side}Arm`, 0.02 * k], [`${side}Arm`, upper - 0.035 * k], [`${side}ForeArm`, upper + 0.035 * k]];
    const armRings: [number, number, THREE.Color][] = [
      [-0.05 * k, 0.05, colors.shirt],
      [0, 0.056, colors.shirt],
      [0.09 * k, 0.05, colors.shirt],
      [upper * 0.62, 0.045, colors.shirt],
      [upper * 0.62, 0.039, colors.skin],
      [upper, 0.036, colors.skin],
      [upper + fore * 0.35, 0.036, colors.skin],
      [upper + fore, 0.028, colors.skin],
    ];
    parts.push(sweep(armRings.map(([d, r, color]) => ({ c: alongArm(d), rx: r * W, rz: r * W, w: blend(d, armStops), color })), names, 16));
    // Leg: hip to ankle, bending at the knee.
    // The thigh starts inside the hips, so it emerges from the torso as one surface instead of showing its cap.
    const hip = at(`${side}UpLeg`);
    const knee = at(`${side}Leg`);
    const ankle = at(`${side}Foot`);
    const legStops: [string, number][] = [['Hips', 0.93], [`${side}UpLeg`, 0.8], [`${side}UpLeg`, knee.y + 0.05 * k], [`${side}Leg`, knee.y - 0.05 * k]];
    // The thighs start high inside the hips and closer together, so together they make the hip width and the crotch.
    // [height, half-width, half-depth]: deep at the top so the two thighs fill the hips' footprint without gaps.
    const legRings: [number, number, number][] = [
      [0.95 * k, 0.058, 0.066],
      [0.86 * k, 0.074, 0.084],
      [0.78 * k, 0.074, 0.08],
      [0.7 * k, 0.068, 0.072],
      [knee.y + 0.06 * k, 0.058, 0.06],
      [knee.y, 0.055, 0.056],
      [knee.y - 0.12 * k, 0.054, 0.056],
      [0.22 * k, 0.045, 0.045],
      [ankle.y + 0.02 * k, 0.04, 0.04],
    ];
    const legAt = (y: number) => {
      const c = hip.clone().lerp(ankle, (hip.y - y) / (hip.y - ankle.y));
      if (y > 0.7 * k) c.x = sx * k * THREE.MathUtils.lerp(0.095, 0.074, smoothstep01((y / k - 0.7) / 0.16));
      return c;
    };
    parts.push(sweep(legRings.map(([y, r, d]) => ({ c: legAt(y), rx: r * W, rz: d * W, w: blend(-y, legStops.map(([b, u]) => [b, -u] as [string, number])), color: colors.pants })), names, 16));
    const hs = h.hand;
    add(ellipsoid(at(`${side}Hand`).add(V(0.045 * sx * hs, 0, 0)), [0.05 * k * hs, 0.022 * k * hs * (style === 'cartoon' ? 1.5 : 1), 0.04 * k * hs]), `${side}Hand`, colors.skin);
    // Rounded shoes: a heel-to-ball shell on the foot and a toe cap that bends with the toes.
    add(ellipsoid(at(`${side}Foot`).add(V(0, -0.04, -0.035)), [0.056 * W, 0.052 * k, 0.115 * k]), `${side}Foot`, colors.shoes);
    add(ellipsoid(at(`${side}ToeBase`).add(V(0, 0.012, -0.04)), [0.052 * W, 0.04 * k, 0.07 * k]), `${side}ToeBase`, colors.shoes);
  }
  const merged = mergeGeometries(parts.map((p) => (p.index ? p : p)), false);
  if (!merged) throw new Error('could not merge the character body');
  merged.computeBoundingBox();
  return merged;
}

// ---------------------------------------------------------------------------------------------------------------
// Clips

const FPS = 30;
const STAND: Angles = { armL: [82, 0, 8], armR: [82, 0, 8], legL: [0, 0, 0], legR: [0, 0, 0] };

function clipFrom(rig: Rig, name: string, duration: number, poseAt: (t: number) => Pose): THREE.AnimationClip {
  const n = Math.round(duration * FPS);
  const times = new Float32Array(n + 1);
  const quats = new Map<string, Float32Array>();
  const hip = new Float32Array((n + 1) * 3);
  for (const b of rig.bones.keys()) quats.set(b, new Float32Array((n + 1) * 4));
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * duration;
    times[i] = Math.round(t * 1e5) / 1e5;
    const pose = poseAt(t);
    for (const b of rig.bones.keys()) (pose.rot[b] ?? new THREE.Quaternion()).toArray(quats.get(b)!, i * 4);
    const r = rig.rest.get('Hips')!;
    hip.set([r.x + pose.hip[0], r.y + pose.hip[1], r.z + pose.hip[2]], i * 3);
  }
  const round = (a: Float32Array) => a.map((v) => Math.round(v * 1e5) / 1e5);
  const tracks: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack(`${RIG_PREFIX}Hips.position`, times, round(hip))];
  for (const [b, q] of quats) {
    // Bones that never move (the end bones) get no track.
    let moves = false;
    for (let i = 0; i < q.length; i += 4) if (Math.abs(q[i]) + Math.abs(q[i + 1]) + Math.abs(q[i + 2]) > 1e-6) moves = true;
    if (moves) tracks.push(new THREE.QuaternionKeyframeTrack(`${RIG_PREFIX}${b}.quaternion`, times, round(q)));
  }
  return new THREE.AnimationClip(name, duration, tracks);
}

const TAU = Math.PI * 2;
const smooth = (x: number) => x * x * (3 - 2 * x);

/** A gait: the stance foot is planted and slides back at constant speed (so matchSpeed has no foot slide); legs by 2-bone IK. */
interface Gait {
  /** Stance travel of each foot, metres at 1.75 m. */
  step: number;
  /** Fraction of the cycle each foot is on the ground (> 0.5 walks, < 0.5 runs with flight). */
  stance: number;
  /** Swing-foot lift, metres at 1.75 m. */
  lift: number;
  /** Hip height as a fraction of the leg's reach over the stance foot (< 1 keeps the knee soft). */
  reach: number;
  /** Extra hip rise during flight, metres at 1.75 m. */
  flight: number;
  /** Walks vault over the planted leg (highest mid-stance); runs compress (lowest mid-stance), metres at 1.75 m. */
  compress: number;
  arm: number;
  armLower: number;
  elbow: number;
  lean: number;
  hipYaw: number;
}

const WALK: Gait = { step: 0.66, stance: 0.62, lift: 0.11, reach: 0.985, flight: 0, compress: 0, arm: 17, armLower: 80, elbow: 16, lean: 3, hipYaw: 3 };
const RUN: Gait = { step: 0.72, stance: 0.33, lift: 0.28, reach: 0.975, flight: 0.07, compress: 0.035, arm: 38, armLower: 74, elbow: 88, lean: 11, hipYaw: 6 };

/** Metres one cycle of the gait covers at height factor k. */
export const gaitStride = (g: Gait, k: number) => (g.step / g.stance) * k;

/** Where a foot is at leg phase q (0 = touch-down at the front): z relative to the hips and its lift. */
function footAt(g: Gait, q: number, k: number): { z: number; lift: number; planted: boolean } {
  const half = (g.step * k) / 2;
  if (q < g.stance) return { z: -half + (2 * half * q) / g.stance, lift: 0, planted: true };
  const s = (q - g.stance) / (1 - g.stance);
  return { z: half - 2 * half * smooth(s), lift: g.lift * k * Math.sin(Math.PI * s) ** 1.2, planted: false };
}

function gaitPose(rig: Rig, g: Gait, p: number, rnd: number): Pose {
  const k = rig.k;
  const L1 = 0.42 * k;
  const L2 = 0.415 * k;
  const reachMax = (L1 + L2) * 0.9995;
  const ankle = 0.085 * k;
  const hipToRoot = 0.03 * k; // UpLeg sits 3 cm below the Hips bone
  const feet = { Left: footAt(g, p % 1, k), Right: footAt(g, (p + 0.5) % 1, k) };
  // Hip height: the leg over the planted foot sets it (inverted pendulum); in flight, the last stance height plus a hop.
  const hipOver = (z: number) => Math.sqrt(Math.max(0, (L1 + L2) ** 2 - z * z)) * g.reach + ankle + hipToRoot;
  const planted = Object.values(feet).filter((f) => f.planted);
  let hipY: number;
  if (planted.length && g.compress > 0) {
    const f = planted[0];
    const u = (f.z / ((g.step * k) / 2) + 1) / 2;
    hipY = hipOver((g.step * k) / 2) - g.compress * k * Math.sin(Math.PI * u);
  } else if (planted.length) hipY = Math.min(...planted.map((f) => hipOver(f.z)));
  else {
    // Flight: u goes 0 → 1 between one foot's toe-off and the other's touch-down.
    const q = (p % 0.5) / 0.5;
    const u = (q - g.stance * 2) / (1 - g.stance * 2);
    hipY = hipOver((g.step * k) / 2) + g.flight * k * Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
  }
  const leg = (f: { z: number; lift: number; planted: boolean }): [number, number, number] => {
    const dy = ankle + f.lift - (hipY - hipToRoot);
    const dz = f.z;
    const dist = Math.min(reachMax, Math.hypot(dy, dz));
    const alpha = Math.atan2(-dz, -dy); // forward of straight down
    const phi = Math.acos(Math.min(1, (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist)));
    const bend = Math.PI - Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2))));
    return [THREE.MathUtils.radToDeg(alpha + phi), THREE.MathUtils.radToDeg(bend), f.planted ? 0 : -12 * Math.sin(Math.PI * Math.min(1, f.lift / (g.lift * k)))];
  };
  const c = Math.cos(TAU * p);
  const angles: Angles = {
    legL: leg(feet.Left),
    legR: leg(feet.Right),
    armL: [g.armLower, -g.arm * c, g.elbow + 8 * Math.max(0, c)],
    armR: [g.armLower, g.arm * c, g.elbow + 8 * Math.max(0, -c)],
    hipYaw: g.hipYaw * c,
    chestYaw: -g.hipYaw * 1.6 * c,
    lean: g.lean + rnd,
    headYaw: 0.5 * g.hipYaw * c,
  };
  return anglesToPose(angles, [0, hipY - rig.rest.get('Hips')!.y, 0]);
}

function lerpAngles(a: Angles, b: Angles, x: number): Angles {
  const l = (u: number, v: number) => u + (v - u) * x;
  const l3 = (u: [number, number, number], v: [number, number, number]): [number, number, number] => [l(u[0], v[0]), l(u[1], v[1]), l(u[2], v[2])];
  return {
    armL: l3(a.armL, b.armL),
    armR: l3(a.armR, b.armR),
    legL: l3(a.legL, b.legL),
    legR: l3(a.legR, b.legR),
    lean: l(a.lean ?? 0, b.lean ?? 0),
    headPitch: l(a.headPitch ?? 0, b.headPitch ?? 0),
    headYaw: l(a.headYaw ?? 0, b.headYaw ?? 0),
    chestYaw: l(a.chestYaw ?? 0, b.chestYaw ?? 0),
    hipRoll: l(a.hipRoll ?? 0, b.hipRoll ?? 0),
    hipYaw: l(a.hipYaw ?? 0, b.hipYaw ?? 0),
  };
}

/** Eases in and out, overshooting the target slightly before settling (follow-through). */
const settle = (x: number) => {
  const c = 1.4;
  const u = x - 1;
  return 1 + (c + 1) * u ** 3 + c * u ** 2;
};

/** Key poses [time, angles, lift] played with easing: smooth in and out, or with a small overshoot when `overshoot`. */
function keyed(keys: [number, Angles, number][], overshoot = false): (t: number) => { a: Angles; lift: number } {
  return (t) => {
    let i = 0;
    while (i < keys.length - 2 && keys[i + 1][0] <= t) i++;
    const [t0, a0, l0] = keys[i];
    const [t1, a1, l1] = keys[i + 1];
    const raw = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    const x = overshoot ? settle(raw) : smooth(raw);
    return { a: lerpAngles(a0, a1, x), lift: l0 + (l1 - l0) * smooth(raw) };
  };
}

/** Adds a slow breath and a little head drift so held poses never freeze. */
function alive(a: Angles, t: number, amount = 1): Angles {
  const f = TAU * t;
  return {
    ...a,
    lean: (a.lean ?? 0) + 0.8 * amount * Math.sin(f / 2.6),
    headYaw: (a.headYaw ?? 0) + 2 * amount * Math.sin(f / 3.1 + 1),
    headPitch: (a.headPitch ?? 0) + 1 * amount * Math.sin(f / 2.2),
  };
}

const POINT_R: Angles = { ...STAND, armR: [92, 86, 4], chestYaw: -8, headYaw: -6, lean: 2 };
const HAND_TO_MOUTH: Angles = { ...STAND, armR: [106, 38, 132], headPitch: 4, lean: 3, chestYaw: -4 };
const CROUCH_REACH: Angles = { armL: [84, 52, 12], armR: [84, 52, 12], legL: [62, 100, 0], legR: [62, 100, 0], lean: 32, headPitch: 18 };
const CARRY: Angles = { armL: [96, 42, 78], armR: [96, 42, 78], legL: [0, 0, 0], legR: [0, 0, 0], lean: -2, headPitch: 6 };
const FLOAT: Angles = { armL: [62, 10, 18], armR: [62, 10, 18], legL: [14, 26, -22], legR: [20, 34, -22], lean: 2 };

/**
 * The acting clips: [name, seconds, loops, pose at t (angles and lift above the ground)]. Loops start and end on the same
 * pose; one-shots start and end near the standing pose so the scene can chain them with crossfades.
 */
function actingClips(): [string, number, boolean, (t: number) => { a: Angles; lift: number }][] {
  const pointKeys = keyed([[0, STAND, 0], [0.45, POINT_R, 0], [1.3, { ...POINT_R, armR: [90, 84, 6] }, 0], [1.8, STAND, 0]], true);
  const nodKeys = keyed([[0, STAND, 0], [0.22, { ...STAND, headPitch: 16, lean: 2 }, 0], [0.42, { ...STAND, headPitch: -3 }, 0], [0.62, { ...STAND, headPitch: 12, lean: 1 }, 0], [1.0, STAND, 0]]);
  const sniffUp: Angles = { ...STAND, headPitch: -20, lean: -5, armL: [84, -4, 14], armR: [84, -4, 14] };
  const sniffKeys = keyed([[0, STAND, 0], [0.4, sniffUp, 0.01], [1.5, { ...sniffUp, headPitch: -16, headYaw: 8 }, 0.01], [2.0, STAND, 0]]);
  const eatKeys = keyed([[0, STAND, 0], [0.55, HAND_TO_MOUTH, 0], [1.25, { ...HAND_TO_MOUTH, armR: [104, 36, 128], headPitch: 8 }, 0], [1.75, { ...STAND, armR: [92, 34, 96] }, 0], [2.2, STAND, 0]], true);
  const pickKeys = keyed([[0, STAND, 0], [0.7, CROUCH_REACH, 0], [0.95, { ...CROUCH_REACH, armL: [86, 48, 18], armR: [86, 48, 18] }, 0], [1.6, CARRY, 0], [2.0, CARRY, 0]], true);
  return [
    [
      'Talk',
      3,
      true,
      (t) => {
        const f = (TAU * t) / 3;
        return {
          a: {
            ...STAND,
            armR: [80, 24 + 14 * Math.sin(2 * f), 58 + 22 * Math.sin(3 * f + 0.6)],
            armL: [83, 10 + 8 * Math.sin(2 * f + 2), 30 + 14 * Math.sin(3 * f + 2.4)],
            headPitch: 3 * Math.sin(4 * f),
            headYaw: 7 * Math.sin(f + 0.5),
            chestYaw: 4 * Math.sin(f),
            hipRoll: 1 * Math.sin(f),
            lean: 1 + 1.2 * Math.sin(2 * f),
          },
          lift: 0,
        };
      },
    ],
    ['Point', 1.8, false, (t) => { const r = pointKeys(t); return { a: alive(r.a, t, 0.6), lift: r.lift }; }],
    ['Nod', 1.0, false, nodKeys],
    [
      'Sniff',
      2.0,
      false,
      (t) => {
        const r = sniffKeys(t);
        // Three quick sniffs while the head is up.
        const sniffs = t > 0.45 && t < 1.45 ? 3 * Math.max(0, Math.sin(TAU * 3 * (t - 0.45))) : 0;
        return { a: { ...r.a, headPitch: (r.a.headPitch ?? 0) - sniffs, lean: (r.a.lean ?? 0) - sniffs * 0.3 }, lift: r.lift };
      },
    ],
    [
      'Eat',
      2.2,
      false,
      (t) => {
        const r = eatKeys(t);
        const chew = t > 0.6 && t < 1.3 ? 2.5 * Math.sin(TAU * 4 * (t - 0.6)) : 0;
        return { a: { ...r.a, headPitch: (r.a.headPitch ?? 0) + chew }, lift: r.lift };
      },
    ],
    ['PickUp', 2.0, false, pickKeys],
    [
      'Float',
      3,
      true,
      (t) => {
        const f = (TAU * t) / 3;
        return {
          a: {
            ...FLOAT,
            armL: [62 + 6 * Math.sin(f), 10 + 6 * Math.sin(f + 1), 18],
            armR: [62 + 6 * Math.sin(f + 0.4), 10 + 6 * Math.sin(f + 1.4), 18],
            legL: [14 + 6 * Math.sin(f + 0.8), 26 + 6 * Math.sin(f + 0.8), -22],
            legR: [20 + 6 * Math.sin(f + 2.2), 34 + 6 * Math.sin(f + 2.2), -22],
            hipRoll: 2 * Math.sin(f),
            headYaw: 6 * Math.sin(f + 1),
          },
          lift: 0.16 + 0.04 * Math.sin(f),
        };
      },
    ],
    [
      'LookAround',
      4,
      true,
      (t) => {
        const f = (TAU * t) / 4;
        // The body follows the head a little and shifts its weight, so the scan never reads as a frozen pose.
        return {
          a: {
            ...STAND,
            armL: [82 + 3 * Math.sin(f + 0.6), 4 * Math.sin(f), 10],
            armR: [82 + 3 * Math.sin(f + 0.9), -4 * Math.sin(f), 10],
            headYaw: 38 * Math.sin(f),
            chestYaw: 14 * Math.sin(f - 0.4),
            hipYaw: 5 * Math.sin(f - 0.7),
            hipRoll: 2 * Math.sin(2 * f),
            headPitch: 4 * Math.sin(2 * f),
            lean: 1 + Math.sin(2 * f + 1),
          },
          lift: 0,
        };
      },
    ],
  ];
}

/** Key poses of the jump: [time, angles, lift above the grounded pose]. */
const JUMP_KEYS: [number, Angles, number][] = [
  [0, STAND, 0],
  [0.36, { armL: [82, -45, 20], armR: [82, -45, 20], legL: [48, 82, 0], legR: [48, 82, 0], lean: 24, headPitch: -10 }, 0],
  [0.5, { armL: [70, 150, 10], armR: [70, 150, 10], legL: [6, 4, -25], legR: [6, 4, -25], lean: 4, headPitch: 5 }, 0.06],
  [0.76, { armL: [72, 130, 25], armR: [72, 130, 25], legL: [34, 55, 0], legR: [34, 55, 0], lean: 6 }, 0.42],
  [1.0, { armL: [76, 55, 20], armR: [76, 55, 20], legL: [12, 10, 0], legR: [12, 10, 0], lean: 6 }, 0],
  [1.14, { armL: [80, 25, 25], armR: [80, 25, 25], legL: [40, 70, 0], legR: [40, 70, 0], lean: 18 }, 0],
  [1.5, STAND, 0],
];

/** Builds the character and its clips. */
export function buildCharacter(params: CharacterParams): { root: THREE.Group; clips: THREE.AnimationClip[]; info: CharacterInfo } {
  const heightM = params.heightM ?? 1.75;
  const style = params.style ?? 'human';
  const rng = mulberry32(((params.seed ?? 1) * 2654435761) >>> 0);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rng() * arr.length)];
  const alien = style === 'alien';
  const suit = pick(ALIEN_SUIT);
  const colors: Colors = {
    skin: new THREE.Color(params.palette?.skin ?? pick(alien ? ALIEN_SKIN : SKIN)),
    hair: new THREE.Color(params.palette?.hair ?? pick(alien ? ACCENT : HAIR)),
    shirt: new THREE.Color(params.palette?.shirt ?? (alien ? suit : pick(SHIRT))),
    pants: new THREE.Color(params.palette?.pants ?? (alien ? suit : pick(PANTS))),
    shoes: new THREE.Color(params.palette?.shoes ?? (alien ? '#2b2b38' : pick(SHOES))),
    eyes: new THREE.Color(params.palette?.eyes ?? (alien ? '#0c0c12' : '#3d2a1c')),
    white: new THREE.Color('#f4f1ea'),
    dark: new THREE.Color('#141414'),
  };
  const w = { slim: 0.85, average: 1, stocky: 1.22 }[params.build ?? 'average'] * (alien ? 0.82 : style === 'cartoon' ? 1.18 : 1);
  const lean = (rng() - 0.5) * 3;

  // The head's size differs by style: scale the whole rig so the top of the head is at heightM.
  const top = HEADS[style].c[1] + HEADS[style].r[1] + (alien && params.antennae !== false ? 0.17 : 0);
  const k = heightM / Math.max(1.75, top);
  const rig = buildRig(k);
  const body = buildBody(rig, w, colors, style, alien && params.antennae !== false);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0 });
  mat.name = 'character';
  const mesh = new THREE.SkinnedMesh(body, mat);
  mesh.name = 'body';
  const ordered = [...rig.bones.values()];
  rig.root.add(mesh);
  rig.root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(ordered), new THREE.Matrix4());

  const walkT = 1.1;
  const runT = 0.68;
  const clips = [
    clipFrom(rig, 'Idle', 3, (t) => {
      const f = (TAU * t) / 3;
      return grounded(rig, {
        ...STAND,
        armL: [82, 1.5 * Math.sin(f), 9],
        armR: [82, 1.5 * Math.sin(f + 0.5), 9],
        hipRoll: 1.2 * Math.sin(f),
        lean: 1.5 * Math.sin(2 * f),
        headYaw: 5 * Math.sin(f + 1),
      }, [0, 0], 0.004 * k * Math.sin(2 * f));
    }),
    clipFrom(rig, 'Walk', walkT, (t) => gaitPose(rig, WALK, t / walkT, lean)),
    clipFrom(rig, 'Run', runT, (t) => gaitPose(rig, RUN, t / runT, lean)),
    clipFrom(rig, 'Jump', 1.5, (t) => {
      let i = 0;
      while (i < JUMP_KEYS.length - 2 && JUMP_KEYS[i + 1][0] <= t) i++;
      const [t0, a0, l0] = JUMP_KEYS[i];
      const [t1, a1, l1] = JUMP_KEYS[i + 1];
      const x = smooth(Math.min(1, Math.max(0, (t - t0) / (t1 - t0))));
      return grounded(rig, lerpAngles(a0, a1, x), [0, 0], (l0 + (l1 - l0) * x) * k);
    }),
    clipFrom(rig, 'Wave', 2, (t) => {
      const f = TAU * 2 * t;
      return grounded(rig, {
        ...STAND,
        armR: [-28, 10, 0],
        waveR: 66 + 20 * Math.sin(f),
        hipRoll: -1.5,
        headYaw: 6,
        headPitch: 3,
      });
    }),
  ];

  for (const [name, duration, loops, at] of actingClips()) {
    clips.push(
      clipFrom(rig, name, duration, (t) => {
        // Loops wrap exactly; one-shots use the key poses as given.
        const r = at(loops ? t % duration : t);
        return grounded(rig, r.a, [0, 0], r.lift * k);
      }),
    );
  }

  // Back to the bind pose for export.
  applyPose(rig, { rot: {}, hip: [0, 0, 0] });
  const info: CharacterInfo = {
    rig: 'mixamo',
    bones: ordered.map((b) => b.name),
    clips: Object.fromEntries(clips.map((c) => [c.name, { durationSec: c.duration }])),
  };
  info.clips.Walk.strideM = Math.round(gaitStride(WALK, k) * 1000) / 1000;
  info.clips.Run.strideM = Math.round(gaitStride(RUN, k) * 1000) / 1000;
  applyPose(rig, { rot: {}, hip: [0, 0, 0] });
  for (const side of ['Left', 'Right'] as const) for (const m of rig.markers[side]) m.removeFromParent();
  return { root: rig.root, clips, info };
}
