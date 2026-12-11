/**
 * Quality gate measurements (design 2026-12-10 quality gate §1): after the colour frame is drawn, a flat ID pass
 * (one unlit colour per subject, everything else hidden) is rendered off screen, and each subject's pixels are read
 * against the colour frame: share of the frame, box, tones, surface detail. The colour frame is left untouched.
 */
import * as THREE from 'three';
import type { Box, FrameStats, ObjectStats } from '../src/gate/types.ts';
import { restGap, type RestBox } from '../src/gate/rest.ts';

export interface MeasureInput {
  three: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  time: number;
  /** Subject roots by id, in the caller's order. Missing or hidden ones are skipped. */
  subjects: { id: string; root: THREE.Object3D }[];
  /** Other solid objects something could rest on. */
  supports: THREE.Object3D[];
  /** Height of the ground (top of the floor). */
  groundY: number;
  /** Subjects exempt from the floating test (held, simulated, flying, or declared floating). */
  exempt: (id: string) => boolean;
  captionBox: Box | null;
}

let target: THREE.WebGLRenderTarget | null = null;
let scratch: CanvasRenderingContext2D | null = null;
const idMaterials = new WeakMap<THREE.Material, THREE.MeshBasicMaterial>();

function idMaterial(original: THREE.Material, color: THREE.Color): THREE.MeshBasicMaterial {
  let m = idMaterials.get(original);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, side: original.side });
    idMaterials.set(original, m);
  }
  m.color.copy(color);
  if (m.clippingPlanes !== original.clippingPlanes) {
    m.clippingPlanes = original.clippingPlanes;
    m.needsUpdate = true;
  }
  return m;
}

const luma = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** The colour frame's luma (from the WebGL canvas: the 3D frame without captions or overlays), row 0 at the top. */
function frameLuma(canvas: HTMLCanvasElement, width: number, height: number): Float32Array {
  if (!scratch || scratch.canvas.width !== width || scratch.canvas.height !== height) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    scratch = c.getContext('2d', { willReadFrequently: true })!;
  }
  scratch.clearRect(0, 0, width, height);
  scratch.drawImage(canvas, 0, 0);
  const px = scratch.getImageData(0, 0, width, height).data;
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = luma(px[4 * i], px[4 * i + 1], px[4 * i + 2]);
  return out;
}

/** The subject number an ID-pass pixel holds (1..count), or 0 for background, including any stray value past count. */
export function decodeId(r: number, g: number, count: number): number {
  const v = r | (g << 8);
  return v <= count ? v : 0;
}

/** Renders the ID pass; returns per pixel (row 0 at the top) 0 for background or 1 + the subject's index. */
function idPass(inp: MeasureInput, width: number, height: number): Uint16Array {
  const { three, renderer, camera } = inp;
  if (!target || target.width !== width || target.height !== height) {
    target?.dispose();
    target = new THREE.WebGLRenderTarget(width, height, { samples: 0, depthBuffer: true, type: THREE.UnsignedByteType });
  }
  const saved = {
    background: three.background,
    environment: three.environment,
    fog: three.fog,
    toneMapping: renderer.toneMapping,
    target: renderer.getRenderTarget(),
    autoShadows: renderer.shadowMap.autoUpdate,
    clearColor: renderer.getClearColor(new THREE.Color()),
    clearAlpha: renderer.getClearAlpha(),
  };
  const visibility = new Map<THREE.Object3D, boolean>();
  const swapped = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  const roots = new Set(inp.subjects.map((s) => s.root));
  try {
    for (const child of three.children) {
      visibility.set(child, child.visible);
      if (!roots.has(child)) child.visible = false;
    }
    const color = new THREE.Color();
    inp.subjects.forEach(({ root }, k) => {
      const n = k + 1;
      color.setRGB((n & 255) / 255, ((n >> 8) & 255) / 255, 0, THREE.LinearSRGBColorSpace);
      root.traverse((node) => {
        if (node.userData.revealHelper) {
          visibility.set(node, node.visible);
          node.visible = false;
          return;
        }
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh) return;
        swapped.set(mesh, mesh.material);
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => idMaterial(m, color)) : idMaterial(mesh.material, color);
      });
    });
    three.background = null;
    three.environment = null;
    three.fog = null;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, true);
    renderer.render(three, camera);
    const buf = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, buf);
    const ids = new Uint16Array(width * height);
    for (let y = 0; y < height; y++) {
      const src = (height - 1 - y) * width;
      for (let x = 0; x < width; x++) {
        const p = (src + x) * 4;
        ids[y * width + x] = decodeId(buf[p], buf[p + 1], inp.subjects.length);
      }
    }
    return ids;
  } finally {
    for (const [mesh, m] of swapped) mesh.material = m;
    for (const [node, v] of visibility) node.visible = v;
    three.background = saved.background;
    three.environment = saved.environment;
    three.fog = saved.fog;
    renderer.toneMapping = saved.toneMapping;
    renderer.shadowMap.autoUpdate = saved.autoShadows;
    renderer.setClearColor(saved.clearColor, saved.clearAlpha);
    renderer.setRenderTarget(saved.target);
  }
}

function triangles(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || node.userData.revealHelper) return;
    const g = mesh.geometry;
    n += Math.floor((g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3);
  });
  return n;
}

/** A colour or normal map on any material (procedural roughness wear alone is not a surface texture). */
function textured(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (found || !mesh.isMesh || node.userData.revealHelper) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const s = m as THREE.MeshStandardMaterial;
      if (s.map || s.normalMap) found = true;
    }
  });
  return found;
}

const _box = new THREE.Box3();
const _other = new THREE.Box3();

const toRest = (b: THREE.Box3): RestBox => ({ minX: b.min.x, maxX: b.max.x, minY: b.min.y, maxY: b.max.y, minZ: b.min.z, maxZ: b.max.z });

/** Gap between the object's lowest point and what holds it up (see src/gate/rest.ts). */
function bottomGap(root: THREE.Object3D, inp: MeasureInput): number {
  root.updateMatrixWorld(true);
  _box.setFromObject(root);
  if (_box.isEmpty()) return 0;
  const others: RestBox[] = [];
  for (const o of inp.supports) {
    if (o === root || !o.visible) continue;
    o.updateMatrixWorld(true);
    _other.setFromObject(o);
    if (!_other.isEmpty()) others.push(toRest(_other));
  }
  return restGap(toRest(_box), others, inp.groundY);
}

const percentile = (sorted: Float32Array, q: number) => sorted[Math.floor(q * (sorted.length - 1))];

/** Measures the frame currently drawn on the WebGL canvas (the scene must be posed for inp.time). */
export function measureFrame(inp: MeasureInput, glCanvas: HTMLCanvasElement): FrameStats {
  const width = glCanvas.width;
  const height = glCanvas.height;
  const subjects = inp.subjects.filter((s) => s.root.visible);
  const lum = frameLuma(glCanvas, width, height);
  const ids = idPass({ ...inp, subjects }, width, height);
  const total = width * height;
  const k = subjects.length;
  const count = new Array<number>(k + 1).fill(0);
  const sums = new Array<number>(k + 1).fill(0);
  const lap = new Array<number>(k + 1).fill(0);
  const lapN = new Array<number>(k + 1).fill(0);
  const box = Array.from({ length: k + 1 }, () => [width, height, -1, -1]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const id = ids[i];
      count[id]++;
      sums[id] += lum[i];
      if (id === 0) continue;
      const b = box[id];
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
      if (x > 0 && y > 0 && x < width - 1 && y < height - 1 && ids[i - 1] === id && ids[i + 1] === id && ids[i - width] === id && ids[i + width] === id) {
        lap[id] += Math.abs(4 * lum[i] - lum[i - 1] - lum[i + 1] - lum[i - width] - lum[i + width]);
        lapN[id]++;
      }
    }
  }
  const values = Array.from({ length: k + 1 }, (_, id) => (id === 0 ? new Float32Array(0) : new Float32Array(count[id])));
  const fill = new Array<number>(k + 1).fill(0);
  for (let i = 0; i < total; i++) {
    const id = ids[i];
    if (id !== 0) values[id][fill[id]++] = lum[i];
  }
  const stats: ObjectStats[] = [];
  subjects.forEach((s, j) => {
    const id = j + 1;
    if (count[id] === 0) return;
    const v = values[id].sort();
    const b = box[id];
    stats.push({
      id: s.id,
      share: count[id] / total,
      box: [b[0] / width, b[1] / height, (b[2] + 1) / width, (b[3] + 1) / height],
      lumMean: sums[id] / count[id],
      lumP05: percentile(v, 0.05),
      lumP95: percentile(v, 0.95),
      detail: lapN[id] ? lap[id] / lapN[id] : 0,
      triangles: triangles(s.root),
      textured: textured(s.root),
      bottomGapM: inp.exempt(s.id) ? null : bottomGap(s.root, inp),
    });
  });
  let overlap = 0;
  const cb = inp.captionBox;
  if (cb) {
    const [x0, y0, x1, y1] = [Math.floor(cb[0] * width), Math.floor(cb[1] * height), Math.ceil(cb[2] * width), Math.ceil(cb[3] * height)];
    let over = 0;
    let all = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      all++;
      if (ids[y * width + x] !== 0) over++;
    }
    overlap = all ? over / all : 0;
  }
  return {
    time: inp.time,
    width,
    height,
    subjects: stats,
    subjectShare: (total - count[0]) / total,
    background: { lumMean: count[0] ? sums[0] / count[0] : 0 },
    captionBox: cb,
    captionOverlap: overlap,
  };
}
