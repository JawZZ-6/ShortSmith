import * as THREE from 'three';

/** The kit's material slots (design §1): real metal finishes with light wear. Shared by every kit build. */
export const MATERIALS = {
  'cast-aluminium': { color: '#b9bcbf', metalness: 0.85, roughness: 0.55, wear: 0.18 },
  'machined-aluminium': { color: '#d4d7da', metalness: 0.95, roughness: 0.28, wear: 0.1 },
  'forged-steel': { color: '#8d9298', metalness: 1, roughness: 0.38, wear: 0.14 },
  chrome: { color: '#e8eaec', metalness: 1, roughness: 0.12, wear: 0.05 },
  'black-oxide': { color: '#2a2c2f', metalness: 0.75, roughness: 0.45, wear: 0.12 },
  brass: { color: '#c9a45a', metalness: 1, roughness: 0.3, wear: 0.1 },
  ceramic: { color: '#f2f0ea', metalness: 0, roughness: 0.25, wear: 0.04 },
  gasket: { color: '#4b3f35', metalness: 0, roughness: 0.85, wear: 0.1 },
} as const;
export type MaterialSlot = keyof typeof MATERIALS;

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

/**
 * A 256 px roughness map: the slot's roughness with seeded blotches and fine streaks of wear (glTF reads roughness from
 * the green channel). Deterministic, so two builds are byte-identical.
 */
function wearMap(slot: MaterialSlot, seed: number): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const m = MATERIALS[slot];
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(seed);
  const img = ctx.createImageData(size, size);
  // Value noise on a coarse grid, bilinearly smoothed, plus fine streaks along X (machining marks).
  const g = 16;
  const grid = Array.from({ length: (g + 1) * (g + 1) }, () => rng());
  const streak = Array.from({ length: size }, () => rng());
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * g;
      const gy = (y / size) * g;
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      const fx = gx - ix;
      const fy = gy - iy;
      const v = (i: number, j: number) => grid[j * (g + 1) + i];
      const n = v(ix, iy) * (1 - fx) * (1 - fy) + v(ix + 1, iy) * fx * (1 - fy) + v(ix, iy + 1) * (1 - fx) * fy + v(ix + 1, iy + 1) * fx * fy;
      const r = Math.min(1, Math.max(0.02, m.roughness + m.wear * ((n - 0.5) * 1.4 + (streak[y] - 0.5) * 0.5)));
      const k = (y * size + x) * 4;
      img.data[k] = 255;
      img.data[k + 1] = Math.round(r * 255);
      img.data[k + 2] = 255;
      img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/**
 * One shared material per slot per build, named "kit:<slot>". The GLB carries no textures (the exporter writes images
 * in whatever order their PNGs finish encoding, which would make builds differ byte for byte): the render page adds
 * the wear maps on load with applyKitWear.
 */
export function materialSet(): (slot: MaterialSlot) => THREE.MeshStandardMaterial {
  const cache = new Map<MaterialSlot, THREE.MeshStandardMaterial>();
  return (slot) => {
    let mat = cache.get(slot);
    if (!mat) {
      const m = MATERIALS[slot];
      mat = new THREE.MeshStandardMaterial({ name: `kit:${slot}`, color: m.color, metalness: m.metalness, roughness: m.roughness });
      cache.set(slot, mat);
    }
    return mat;
  };
}

const wearCache = new Map<MaterialSlot, THREE.Texture | null>();

/** Gives a loaded kit material ("kit:<slot>" with no roughness map) its slot's wear map. Other materials are left alone. */
export function applyKitWear(material: THREE.Material): void {
  const std = material as THREE.MeshStandardMaterial;
  const slot = material.name.startsWith('kit:') ? (material.name.slice(4) as MaterialSlot) : null;
  if (!slot || !(slot in MATERIALS) || !std.isMeshStandardMaterial || std.roughnessMap) return;
  if (!wearCache.has(slot)) wearCache.set(slot, wearMap(slot, Object.keys(MATERIALS).indexOf(slot) + 11));
  const map = wearCache.get(slot);
  if (!map) return;
  std.roughnessMap = map;
  std.roughness = 1;
  std.needsUpdate = true;
}
