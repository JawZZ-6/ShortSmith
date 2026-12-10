import * as THREE from 'three';
import { Engine4tParams, engine4tLayout, type Engine4tLayout } from '../engine-4t.ts';
import type { MechanismDef, V3 } from '../types.ts';
import { materialSet, type MaterialSlot } from './materials.ts';

/**
 * three.js build of the four-stroke single (design §1, draft quality). Every node of the definition's contract is a
 * named Group placed at its rest pose; meshes hang under it. Bevelled extrusions and lathe profiles give edges that
 * catch the light. The Blender recipe (part 2) builds the same nodes in more detail.
 */

export type Detail = 'low' | 'high';

interface Ctx {
  seg: number;
  mat: (slot: MaterialSlot) => THREE.MeshStandardMaterial;
}

function mesh(ctx: Ctx, geo: THREE.BufferGeometry, slot: MaterialSlot, name?: string): THREE.Mesh {
  const m = new THREE.Mesh(geo, ctx.mat(slot));
  m.castShadow = true;
  m.receiveShadow = true;
  if (name) m.name = name;
  return m;
}

/** A Group named `name` at a rest pose. */
function node(def: MechanismDef, name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  const r = def.rest[name];
  if (!r) throw new Error(`no rest pose for "${name}"`);
  g.position.fromArray(r.position);
  g.quaternion.fromArray(r.quaternion);
  if (r.scale) g.scale.fromArray(r.scale);
  return g;
}

/** Extrusion along +Z of a shape in XY, centred on z = 0, with rounded edges. */
function extrude(shape: THREE.Shape, depth: number, ctx: Ctx, bevel = Math.min(0.0015, depth / 4)): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(1e-4, depth - 2 * bevel),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: ctx.seg > 40 ? 3 : 1,
    curveSegments: ctx.seg > 40 ? 32 : 10,
  });
  g.translate(0, 0, -(depth - 2 * bevel) / 2);
  return g;
}

/** A lathe around +Y from (radius, y) points, with smooth normals. */
function lathe(points: [number, number][], ctx: Ctx): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)),
    ctx.seg,
  );
}

function circle(shape: THREE.Path, x: number, y: number, r: number): void {
  shape.absarc(x, y, r, 0, Math.PI * 2, false);
}

function holeAt(x: number, y: number, r: number): THREE.Path {
  const p = new THREE.Path();
  p.absarc(x, y, r, 0, Math.PI * 2, true);
  return p;
}

/** Convex hull (monotone chain) of points, counter-clockwise. */
function hull(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

function ringPoints(x: number, y: number, r: number, n: number, from = 0, to = Math.PI * 2): [number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const a = from + ((to - from) * i) / n;
    return [x + r * Math.cos(a), y + r * Math.sin(a)] as [number, number];
  });
}

function shapeOf(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}

function roundedRect(x0: number, y0: number, x1: number, y1: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0);
  s.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x1, y1 - r);
  s.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  s.lineTo(x0 + r, y1);
  s.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + r);
  s.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

function rectHole(x0: number, y0: number, x1: number, y1: number, r: number): THREE.Path {
  const p = new THREE.Path();
  p.moveTo(x0 + r, y0);
  p.absarc(x0 + r, y0 + r, r, Math.PI * 1.5, Math.PI, true);
  p.lineTo(x0, y1 - r);
  p.absarc(x0 + r, y1 - r, r, Math.PI, Math.PI / 2, true);
  p.lineTo(x1 - r, y1);
  p.absarc(x1 - r, y1 - r, r, Math.PI / 2, 0, true);
  p.lineTo(x1, y0 + r);
  p.absarc(x1 - r, y0 + r, r, 0, -Math.PI / 2, true);
  p.closePath();
  return p;
}

/** A flat plate: a shape in the XZ plane (shape y → −z), `thick` tall, its bottom at y = 0. */
function flatPlate(shape: THREE.Shape, thick: number, ctx: Ctx): THREE.BufferGeometry {
  const g = extrude(shape, thick, ctx, Math.min(0.001, thick / 4));
  g.rotateX(-Math.PI / 2);
  g.translate(0, thick / 2, 0);
  return g;
}

/** A spur sprocket of `teeth` teeth at pitch radius R, `thick` deep along Z. */
function sprocket(ctx: Ctx, teeth: number, R: number, thick: number, bore: number): THREE.BufferGeometry {
  const pts: [number, number][] = [];
  const tip = R + 0.0028;
  const root = R - 0.0026;
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const w = (Math.PI * 2) / teeth;
    pts.push([root * Math.cos(a - w * 0.3), root * Math.sin(a - w * 0.3)]);
    pts.push([tip * Math.cos(a - w * 0.12), tip * Math.sin(a - w * 0.12)]);
    pts.push([tip * Math.cos(a + w * 0.12), tip * Math.sin(a + w * 0.12)]);
    pts.push([root * Math.cos(a + w * 0.3), root * Math.sin(a + w * 0.3)]);
  }
  const s = shapeOf(pts);
  s.holes.push(holeAt(0, 0, bore));
  return extrude(s, thick, ctx, 0.0004);
}

function zCylinder(ctx: Ctx, r: number, z0: number, z1: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, z1 - z0, ctx.seg);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, (z0 + z1) / 2);
  return g;
}

/** Points of the hull of circles, counter-clockwise. */
function hullOfCircles(circles: [number, number, number][], n = 48): [number, number][] {
  return hull(circles.flatMap(([x, y, r]) => ringPoints(x, y, r, n)));
}

/**
 * A C-shaped wall: the band between the hull of `circles` and the same hull `t` smaller, open at the top where
 * |x| < openHalf (where the cylinder sits).
 */
function openWall(circles: [number, number, number][], t: number, openHalf: number): THREE.Shape {
  const ring = (k: number) => {
    const pts = hullOfCircles(circles.map(([x, y, r]) => [x, y, r - k]));
    const gap = (p: [number, number]) => p[1] > 0 && Math.abs(p[0]) < openHalf;
    const i = pts.findIndex((p, j) => !gap(p) && gap(pts[(j - 1 + pts.length) % pts.length]));
    return [...pts.slice(i), ...pts.slice(0, i)].filter((p) => !gap(p));
  };
  return shapeOf([...ring(0), ...ring(t).reverse()]);
}

function buildCrankcase(def: MechanismDef, L: Engine4tLayout, ctx: Ctx): THREE.Group {
  const g = node(def, 'crankcase');
  const R = L.r + 0.034;
  const t = 0.005;
  const zBack = L.chainZ - 0.012;
  const zFront = L.bore / 2 + 0.012;
  // The crank chamber, swept back into the gearbox housing behind it (the −X side, under the intake).
  const circles: [number, number, number][] = [
    [0, 0, R],
    [-1.55 * R, -0.18 * R, 0.82 * R],
    [-0.6 * R, -0.45 * R, 0.9 * R],
  ];
  const wallGeo = extrude(openWall(circles, t, L.bore / 2 + 0.006), zFront - zBack, ctx);
  wallGeo.translate(0, 0, (zFront + zBack) / 2);
  g.add(mesh(ctx, wallGeo, 'cast-aluminium', 'crankcase-wall'));
  for (const [z, name] of [
    [zBack, 'crankcase-cover-chain'],
    [zFront, 'crankcase-cover-front'],
  ] as const) {
    const cover = shapeOf(hullOfCircles(circles.map(([x, y, r]) => [x, y, r + 0.002])));
    cover.holes.push(holeAt(0, 0, 0.012));
    const geo = extrude(cover, 0.006, ctx);
    geo.translate(0, 0, z);
    g.add(mesh(ctx, geo, 'cast-aluminium', name));
  }
  return g;
}

function buildCrankshaft(def: MechanismDef, L: Engine4tLayout, p: Engine4tParams, ctx: Ctx): THREE.Group {
  const g = node(def, 'crankshaft');
  const web = 0.011;
  const gap = 0.0095;
  const rw = L.r + 0.019;
  const outline = hull([
    ...ringPoints(0, 0, rw, 24, Math.PI * 1.12, Math.PI * 1.88),
    ...ringPoints(0, 0, 0.019, 16),
    ...ringPoints(0, L.r, 0.0155, 16),
  ]);
  for (const side of [-1, 1]) {
    const s = shapeOf(outline);
    const geo = extrude(s, web, ctx);
    geo.translate(0, 0, side * (gap + web / 2));
    g.add(mesh(ctx, geo, 'forged-steel', `web-${side < 0 ? 'back' : 'front'}`));
  }
  g.add(mesh(ctx, zCylinder(ctx, 0.0115, L.chainZ - 0.008, -(gap + web)), 'forged-steel', 'journal-back'));
  g.add(mesh(ctx, zCylinder(ctx, 0.0115, gap + web, L.bore / 2 + 0.03), 'forged-steel', 'journal-front'));
  const pin = node(def, 'crankpin');
  pin.add(mesh(ctx, zCylinder(ctx, 0.0105, -gap - 0.001, gap + 0.001), 'chrome'));
  g.add(pin);
  const spr = node(def, 'crank-sprocket');
  spr.add(mesh(ctx, sprocket(ctx, p.crankSprocketTeeth, L.crankSprocketR, 0.006, 0.0115), 'black-oxide'));
  g.add(spr);
  return g;
}

function buildConrod(def: MechanismDef, L: Engine4tLayout, ctx: Ctx): THREE.Group {
  const g = node(def, 'conrod');
  const small = 0.0115;
  const big = 0.019;
  const s = shapeOf(hull([...ringPoints(0, 0, small, 20), ...ringPoints(0, -L.rod, big, 28)]));
  s.holes.push(holeAt(0, 0, 0.0076));
  s.holes.push(holeAt(0, -L.rod, 0.0108));
  g.add(mesh(ctx, extrude(s, 0.017, ctx), 'forged-steel', 'conrod-body'));
  // A raised I-beam rib on each face, so the rod reads as forged and not as a flat cut-out.
  const rib = shapeOf(hull([...ringPoints(0, -small * 1.6, 0.0045, 10), ...ringPoints(0, -L.rod + big * 1.4, 0.006, 10)]));
  for (const z of [-0.0095, 0.0095]) {
    const geo = extrude(rib, 0.0035, ctx, 0.0008);
    geo.translate(0, 0, z);
    g.add(mesh(ctx, geo, 'forged-steel'));
  }
  return g;
}

function buildPiston(def: MechanismDef, L: Engine4tLayout, ctx: Ctx): THREE.Group {
  const g = node(def, 'piston');
  const R = L.bore / 2 - 0.0002;
  const ch = L.compressionHeight;
  const skirt = 0.4 * L.bore;
  const wall = 0.0032;
  g.add(
    mesh(
      ctx,
      lathe(
        [
          [0, ch + 0.0015],
          [R * 0.7, ch + 0.0012],
          [R - 0.0015, ch],
          [R, ch - 0.0015],
          [R, -skirt + 0.001],
          [R - 0.001, -skirt],
          [R - wall, -skirt],
          [R - wall, ch - 0.009],
          [0, ch - 0.009],
        ],
        ctx,
      ),
      'machined-aluminium',
      'piston-body',
    ),
  );
  const pin = node(def, 'piston-pin');
  pin.add(mesh(ctx, zCylinder(ctx, 0.0075, -R + 0.003, R - 0.003), 'chrome'));
  g.add(pin);
  for (const n of ['ring-top', 'ring-second', 'ring-oil']) {
    const ring = node(def, n);
    const geo = new THREE.TorusGeometry(R - 0.0006, n === 'ring-oil' ? 0.0016 : 0.0011, 8, ctx.seg);
    geo.rotateX(Math.PI / 2);
    ring.add(mesh(ctx, geo, 'black-oxide'));
    g.add(ring);
  }
  return g;
}

function buildCylinder(def: MechanismDef, L: Engine4tLayout, p: Engine4tParams, ctx: Ctx): THREE.Group {
  const g = node(def, 'cylinder');
  const h = L.deck - L.cylinderBase;
  const liner = new THREE.Shape();
  circle(liner, 0, 0, L.bore / 2 + 0.0055);
  liner.holes.push(holeAt(0, 0, L.bore / 2));
  g.add(mesh(ctx, flatPlate(liner, h, ctx), 'cast-aluminium', 'cylinder-barrel'));
  // The block the fins grow from: it wraps the bore and the cam chain tunnel behind it.
  const coreHalf = L.bore / 2 + 0.006;
  const tunnel = [L.chainZ - 0.009, L.chainZ + 0.009];
  const core = roundedRect(-coreHalf, -coreHalf, coreHalf, -(tunnel[0] - 0.004), 0.008);
  core.holes.push(holeAt(0, 0, L.bore / 2 + 0.0055));
  core.holes.push(rectHole(-0.024, -tunnel[1], 0.024, -tunnel[0], 0.003));
  g.add(mesh(ctx, flatPlate(core, h, ctx), 'cast-aluminium', 'cylinder-block'));
  // Cooling fins: square plates with the bore through them and a tunnel for the cam chain at the back.
  const half = L.bore / 2 + 0.024;
  const back = -(Math.abs(L.chainZ) + 0.02);
  const finT = 0.0028;
  const n = p.fins;
  for (let i = 0; i < n; i++) {
    const y = (h * (i + 0.7)) / (n + 0.4);
    const s = roundedRect(-half, -half, half, -back, 0.006);
    s.holes.push(holeAt(0, 0, L.bore / 2 + 0.004));
    const geo = flatPlate(s, finT, ctx);
    geo.translate(0, y - finT / 2, 0);
    g.add(mesh(ctx, geo, 'cast-aluminium', `fin-${i + 1}`));
  }
  return g;
}

function buildHead(def: MechanismDef, L: Engine4tLayout, p: Engine4tParams, ctx: Ctx): THREE.Group {
  const g = node(def, 'head');
  const half = L.bore / 2 + 0.024;
  const back = -(Math.abs(L.chainZ) + 0.012);
  const h = L.headTop - L.deck;
  const t = 0.005;
  // The fire deck: the roof of the combustion chamber, with the valve seats and the plug hole.
  const deck = roundedRect(-half, -half, half, -back, 0.006);
  deck.holes.push(holeAt(-L.valveX, 0, p.intakeValveMm / 2000 + 0.0008));
  deck.holes.push(holeAt(L.valveX, 0, p.exhaustValveMm / 2000 + 0.0008));
  deck.holes.push(holeAt(0, -(L.bore * 0.32), 0.006)); // plug (shape y → −z)
  deck.holes.push(holeAt(0, -L.chainZ, 0.028)); // chain tunnel
  g.add(mesh(ctx, flatPlate(deck, 0.008, ctx), 'cast-aluminium', 'fire-deck'));
  const frame = roundedRect(-half, -half, half, -back, 0.006);
  frame.holes.push(rectHole(-half + t, -half + t, half - t, -back - t, 0.004));
  const walls = flatPlate(frame, h, ctx);
  g.add(mesh(ctx, walls, 'cast-aluminium', 'head-walls'));
  for (let i = 0; i < 3; i++) {
    const fin = roundedRect(-half - 0.012, -half - 0.012, half + 0.012, -back + 0.004, 0.008);
    fin.holes.push(rectHole(-half + 0.002, -half + 0.002, half - 0.002, -back - 0.002, 0.004));
    const geo = flatPlate(fin, 0.0026, ctx);
    geo.translate(0, 0.012 + i * (h - 0.02) / 2.6, 0);
    g.add(mesh(ctx, geo, 'cast-aluminium', `head-fin-${i + 1}`));
  }
  // Ports: curved tubes from above each valve out of the side of the head.
  for (const side of [-1, 1]) {
    const up = side < 0 ? L.up.intake : L.up.exhaust;
    const start = new THREE.Vector3(side * L.valveX + up[0] * 0.012, 0.012, 0);
    const curve = new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(side * L.valveX * 1.6, 0.03, 0), new THREE.Vector3(side * (half + 0.018), 0.026, 0));
    const tube = new THREE.TubeGeometry(curve, 16, (side < 0 ? p.intakeValveMm : p.exhaustValveMm) / 2000, Math.max(12, ctx.seg / 2), false);
    g.add(mesh(ctx, tube, 'cast-aluminium', side < 0 ? 'intake-port' : 'exhaust-port'));
  }
  return g;
}

function buildValveCover(def: MechanismDef, L: Engine4tLayout, ctx: Ctx): THREE.Group {
  const g = node(def, 'valve-cover');
  const half = L.bore / 2 + 0.024;
  const back = -(Math.abs(L.chainZ) + 0.012);
  const lid = roundedRect(-half, -half, half, -back, 0.01);
  const geo = flatPlate(lid, 0.012, ctx);
  g.add(mesh(ctx, geo, 'machined-aluminium', 'valve-cover-lid'));
  return g;
}

function buildValves(def: MechanismDef, L: Engine4tLayout, p: Engine4tParams, ctx: Ctx): THREE.Group[] {
  const out: THREE.Group[] = [];
  for (const side of ['intake', 'exhaust'] as const) {
    const rHead = (side === 'intake' ? p.intakeValveMm : p.exhaustValveMm) / 2000;
    const rStem = 0.0028;
    const v = node(def, `${side}-valve`);
    v.add(
      mesh(
        ctx,
        lathe(
          [
            [0, 0],
            [rHead, 0],
            [rHead, 0.0016],
            [rHead * 0.62, 0.006],
            [rStem + 0.0025, 0.013],
            [rStem, 0.022],
            [rStem, L.stemLen],
            [0, L.stemLen],
          ],
          ctx,
        ),
        'forged-steel',
        `${side}-valve-body`,
      ),
    );
    const ret = node(def, `${side}-retainer`);
    ret.add(mesh(ctx, lathe([[rStem, -0.002], [0.0105, -0.0005], [0.0105, 0.0015], [rStem, 0.0025]], ctx), 'chrome'));
    v.add(ret);
    out.push(v);

    const spring = node(def, `${side}-spring`);
    const joint = def.joints.find((j) => j.kind === 'spring' && j.node === `${side}-spring`) as { lengthM: number };
    const len = joint.lengthM;
    const coils = 6;
    const R = 0.0098;
    const helix = new Helix(R, len, coils);
    spring.add(mesh(ctx, new THREE.TubeGeometry(helix, coils * (ctx.seg > 40 ? 32 : 18), 0.0015, 8, false), 'black-oxide', `${side}-spring-coil`));
    out.push(spring);
  }
  return out;
}

class Helix extends THREE.Curve<THREE.Vector3> {
  readonly radius: number;
  readonly length: number;
  readonly coils: number;
  constructor(radius: number, length: number, coils: number) {
    super();
    this.radius = radius;
    this.length = length;
    this.coils = coils;
  }
  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const a = t * this.coils * Math.PI * 2;
    return target.set(this.radius * Math.cos(a), t * this.length, this.radius * Math.sin(a));
  }
}

function buildRockers(def: MechanismDef, L: Engine4tLayout, ctx: Ctx): THREE.Group[] {
  return (['intake', 'exhaust'] as const).map((side) => {
    const sign = side === 'intake' ? -1 : 1;
    const g = node(def, `${side}-rocker`);
    const pivot = def.rest[`${side}-rocker`].position;
    const face = def.rest[`${side}-valve`].position;
    const up = L.up[side];
    const tip = [face[0] + up[0] * L.stemLen - pivot[0], face[1] + up[1] * L.stemLen - pivot[1]];
    const pad = [sign * 0.01 - pivot[0], L.camY + L.camBaseR + 0.0015 - pivot[1]];
    const s = shapeOf(hull([...ringPoints(0, 0, 0.0065, 16), ...ringPoints(tip[0], tip[1] + 0.004, 0.0042, 12), ...ringPoints(pad[0], pad[1] + 0.003, 0.0045, 12)]));
    s.holes.push(holeAt(0, 0, 0.0035));
    const geo = extrude(s, 0.011, ctx);
    geo.translate(0, 0, sign * -0.003);
    g.add(mesh(ctx, geo, 'forged-steel', `${side}-rocker-arm`));
    return g;
  });
}

function buildCamshaft(def: MechanismDef, L: Engine4tLayout, p: Engine4tParams, ctx: Ctx): THREE.Group {
  const g = node(def, 'camshaft');
  g.add(mesh(ctx, zCylinder(ctx, 0.0085, L.chainZ - 0.004, L.bore / 2), 'forged-steel', 'camshaft-shaft'));
  const rb = L.camBaseR;
  for (const side of ['intake', 'exhaust'] as const) {
    const sign = side === 'intake' ? -1 : 1;
    const valve = def.joints.find((j) => j.kind === 'valve' && j.node === `${side}-valve`) as { openDeg: number; closeDeg: number; liftM: number };
    const rocker = def.joints.find((j) => j.kind === 'rocker' && j.node === `${side}-rocker`) as { armM: number };
    const pivot = def.rest[`${side}-rocker`].position;
    const padArm = Math.hypot(sign * 0.01 - pivot[0], L.camY + rb - pivot[1]);
    const nose = valve.liftM * (padArm / rocker.armM);
    // The lobe pushes the rocker's pad (straight above the cam, offset to its side) at the middle of the valve window.
    const padAngle = Math.atan2(rb, sign * 0.01);
    const centreCrank = (valve.openDeg + valve.closeDeg) / 2;
    const noseAngle = padAngle - ((centreCrank / 2) * Math.PI) / 180;
    const halfWidth = ((((valve.closeDeg - valve.openDeg) / 2) * Math.PI) / 180) / 2 + 0.25;
    const pts: [number, number][] = [];
    const n = ctx.seg * 2;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      let d = Math.abs(((a - noseAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      const bump = d < halfWidth ? Math.cos((d / halfWidth) * (Math.PI / 2)) ** 2 : 0;
      d = rb + nose * bump;
      pts.push([d * Math.cos(a), d * Math.sin(a)]);
    }
    const geo = extrude(shapeOf(pts), 0.008, ctx, 0.0006);
    geo.translate(0, 0, sign * -0.0005 + (sign < 0 ? 0.0045 : -0.0045));
    g.add(mesh(ctx, geo, 'forged-steel', `${side}-lobe`));
  }
  const spr = node(def, 'cam-sprocket');
  spr.add(mesh(ctx, sprocket(ctx, p.camSprocketTeeth, L.camSprocketR, 0.006, 0.0085), 'black-oxide'));
  g.add(spr);
  return g;
}

function buildChain(def: MechanismDef, ctx: Ctx): THREE.Group {
  const g = node(def, 'cam-chain');
  const chain = def.joints.find((j) => j.kind === 'chain');
  if (!chain || chain.kind !== 'chain') return g;
  const len = chain.spacingM;
  const plate = new THREE.BoxGeometry(len * 1.25, 0.0058, 0.0009);
  const roller = new THREE.CylinderGeometry(0.0019, 0.0019, 0.0062, 8);
  roller.rotateX(Math.PI / 2);
  for (const name of chain.nodes) {
    const link = node(def, name);
    for (const z of [-0.0035, 0.0035]) {
      const m = mesh(ctx, plate, 'forged-steel');
      m.position.z = z;
      link.add(m);
    }
    const r = mesh(ctx, roller, 'chrome');
    r.position.x = -len / 2;
    link.add(r);
    g.add(link);
  }
  return g;
}

function buildSparkPlug(def: MechanismDef, ctx: Ctx): THREE.Group {
  const g = node(def, 'spark-plug');
  g.add(mesh(ctx, lathe([[0, -0.002], [0.0012, -0.002], [0.0012, 0], [0.006, 0.0005], [0.006, 0.018], [0, 0.018]], ctx), 'chrome', 'plug-thread'));
  g.add(mesh(ctx, new THREE.CylinderGeometry(0.0095, 0.0095, 0.009, 6).translate(0, 0.0225, 0), 'chrome', 'plug-hex'));
  g.add(mesh(ctx, lathe([[0, 0.027], [0.0062, 0.027], [0.0055, 0.05], [0.0042, 0.058], [0, 0.058]], ctx), 'ceramic', 'plug-insulator'));
  g.add(mesh(ctx, lathe([[0, 0.058], [0.003, 0.058], [0.003, 0.066], [0, 0.066]], ctx), 'chrome', 'plug-terminal'));
  return g;
}

/** Builds the whole engine: one root Group named after the assembly, every contract node under it. */
export function buildEngine4t(def: MechanismDef, detail: Detail): THREE.Group {
  const p = Engine4tParams.parse(def.params);
  const L = engine4tLayout(p);
  const ctx: Ctx = { seg: detail === 'high' ? 64 : 28, mat: materialSet() };
  const root = new THREE.Group();
  root.name = def.type;
  root.add(
    buildCrankcase(def, L, ctx),
    buildCrankshaft(def, L, p, ctx),
    buildConrod(def, L, ctx),
    buildPiston(def, L, ctx),
    buildCylinder(def, L, p, ctx),
    buildHead(def, L, p, ctx),
    buildValveCover(def, L, ctx),
    ...buildValves(def, L, p, ctx),
    ...buildRockers(def, L, ctx),
    buildCamshaft(def, L, p, ctx),
    buildChain(def, ctx),
    buildSparkPlug(def, ctx),
  );
  return root;
}

/** Positions are already in the definition; exported for builders and tests. */
export type { V3 };
