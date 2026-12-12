import * as THREE from 'three';
import { PLACE_KINDS, type PlaceParams } from '../src/scene/effects.ts';
import type { Effect } from './effects.ts';

/**
 * J's outdoor places (design 2026-12-11 §5): a road, race track or dirt trail laid along a path, over open ground, from
 * real CC0 texture sets (colour, normal, roughness). The sky is the scene's background (render-page/main.ts).
 */

export type PlaceMaps = Partial<Record<'asphalt' | 'dirt' | 'wild' | 'lawn' | 'gravel', { color: THREE.Texture; normal: THREE.Texture; roughness: THREE.Texture }>>;

let MAPS: PlaceMaps = {};
/** The loaded texture sets (main.ts loads them before the first object is built). */
export function setPlaceMaps(maps: PlaceMaps): void {
  MAPS = maps;
}

/** Loads every set's maps (colour in sRGB, the others linear), all before the first frame. */
export async function loadPlaceMaps(urls: Record<string, Record<'color' | 'normal' | 'roughness', string>>): Promise<PlaceMaps> {
  const loader = new THREE.TextureLoader();
  const out: PlaceMaps = {};
  await Promise.all(
    Object.entries(urls).map(async ([set, u]) => {
      const [color, normal, roughness] = await Promise.all([u.color, u.normal, u.roughness].map((x) => loader.loadAsync(x)));
      color.colorSpace = THREE.SRGBColorSpace;
      for (const t of [color, normal, roughness]) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 16;
      }
      out[set as keyof PlaceMaps] = { color, normal, roughness };
    }),
  );
  return out;
}

/** Metres per texture repeat, and a tint (the asphalt set is light: real road surface is darker). */
const LOOK: Record<keyof PlaceMaps, { tile: number; tint: string; rough?: number }> = {
  asphalt: { tile: 2.5, tint: '#6e6e6e' },
  dirt: { tile: 2.5, tint: '#ffffff' },
  wild: { tile: 3.5, tint: '#93a07a' },
  lawn: { tile: 5, tint: '#b4c4a0' },
  gravel: { tile: 1.6, tint: '#8a8780' },
};

function surface(set: keyof PlaceMaps, extra: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  const m = MAPS[set];
  if (!m) throw new Error(`the place's ${set} texture set is not loaded (run world_install)`);
  const mat = new THREE.MeshStandardMaterial({ map: m.color, normalMap: m.normal, roughnessMap: m.roughness, color: LOOK[set].tint, roughness: 1, metalness: 0, ...extra });
  placeShader(mat, set === 'wild' || set === 'lawn');
  return mat;
}

/**
 * The sky's light without its sun: a half-size copy of the photo with every pixel brighter than `cap` (luminance)
 * dimmed to it, for the environment's light and reflections. The sun's light then comes only from the key light (the
 * place's sun, measured from the same photo), so shadows are as dark as the sky leaves them instead of being lit by
 * the photo's sun from every side.
 */
export function sunlessSky(hdr: THREE.DataTexture, cap: number): THREE.DataTexture {
  const { width: W, height: H, data } = hdr.image as { width: number; height: number; data: Uint16Array | Float32Array };
  const half = hdr.type === THREE.HalfFloatType;
  const get = half ? (i: number) => THREE.DataUtils.fromHalfFloat((data as Uint16Array)[i]!) : (i: number) => (data as Float32Array)[i]!;
  const w = W >> 1;
  const h = H >> 1;
  const out = new Uint16Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const i = ((2 * y + dy) * W + 2 * x + dx) * 4;
          const pr = get(i);
          const pg = get(i + 1);
          const pb = get(i + 2);
          const l = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
          const k = l > cap ? cap / l : 1;
          r += pr * k;
          g += pg * k;
          b += pb * k;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = THREE.DataUtils.toHalfFloat(r / 4);
      out[o + 1] = THREE.DataUtils.toHalfFloat(g / 4);
      out[o + 2] = THREE.DataUtils.toHalfFloat(b / 4);
      out[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.colorSpace = hdr.colorSpace;
  tex.flipY = hdr.flipY;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

let SKY: { tex: THREE.Texture; rotation: number } | null = null;
/** The place's sky (equirectangular) and its turn about the vertical (radians), as the scene's background shows it. */
export function setPlaceSky(tex: THREE.Texture | null, rotation: number): void {
  SKY = tex ? { tex, rotation } : null;
}

/** Where the place's own ground gives way to the sky photo's ground (metres from the camera). */
const FADE_NEAR = 45;
const FADE_FAR = 220;

/**
 * The place's surfaces, changed in the shader: `untile` breaks up visible tiling on wide surfaces (the colour is the
 * average of the texture at its own scale and at a larger, turned scale, times a slow light-dark wash); and with a sky,
 * every surface melts into the sky photo's own ground with distance (what the photo shows in that direction), so the
 * open country runs on to the photo's real horizon (hills, mountains, trees) without a seam.
 */
function placeShader(mat: THREE.MeshStandardMaterial, untile: boolean): void {
  const sky = SKY;
  mat.customProgramCacheKey = () => `place-${untile}-${!!sky}`;
  mat.onBeforeCompile = (sh) => {
    if (untile) {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <map_fragment>',
        /* glsl */ `
        #ifdef USE_MAP
          vec2 uvA = vMapUv;
          vec2 uvB = mat2(0.8, 0.6, -0.6, 0.8) * vMapUv * 0.31 + vec2(0.37, 0.11);
          vec4 tA = texture2D(map, uvA);
          vec4 tB = texture2D(map, uvB);
          float wash = 0.88 + 0.12 * sin(vMapUv.x * 0.21 + 1.3) * sin(vMapUv.y * 0.17 + 0.4);
          diffuseColor *= vec4(mix(tA.rgb, tB.rgb, 0.45) * wash, 1.0);
        #endif`,
      );
    }
    if (!sky) return;
    sh.uniforms.uSky = { value: sky.tex };
    // The background turns its photo by the inverse of backgroundRotation (three.js WebGLBackground).
    sh.uniforms.uSkyRot = { value: -sky.rotation };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlaceWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvPlaceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlaceWorld;\nuniform sampler2D uSky;\nuniform float uSkyRot;')
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        {
          vec3 dw = normalize(vPlaceWorld - cameraPosition);
          float cr = cos(uSkyRot);
          float sr = sin(uSkyRot);
          vec3 d = vec3(cr * dw.x + sr * dw.z, dw.y, -sr * dw.x + cr * dw.z);
          vec2 suv = vec2(atan(d.z, d.x) * RECIPROCAL_PI2 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5);
          float f = smoothstep(${FADE_NEAR.toFixed(1)}, ${FADE_FAR.toFixed(1)}, length(vPlaceWorld.xz - cameraPosition.xz));
          outgoingLight = mix(outgoingLight, texture2D(uSky, suv).rgb, f);
        }
        #include <opaque_fragment>`,
      );
  };
}

interface Station {
  c: THREE.Vector3;
  n: THREE.Vector3;
  s: number;
  /** Curvature, 1/m (+ left). */
  k: number;
}

/** The centreline: through the path (centripetal Catmull-Rom), carried on straight past both ends, every 0.5 m. */
function stations(path: [number, number, number][], extend: number): Station[] {
  const pts = path.map((p) => new THREE.Vector3(...p));
  const curve = pts.length > 2 ? new THREE.CatmullRomCurve3(pts, false, 'centripetal') : new THREE.LineCurve3(pts[0]!, pts[1]!);
  const len = curve.getLength();
  const step = 0.5;
  const out: THREE.Vector3[] = [];
  const t0 = curve.getTangentAt(0).setY(0).normalize();
  const t1 = curve.getTangentAt(1).setY(0).normalize();
  const p0 = curve.getPointAt(0);
  const p1 = curve.getPointAt(1);
  for (let d = extend; d > 0; d -= step) out.push(p0.clone().addScaledVector(t0, -d));
  const n = Math.max(2, Math.ceil(len / step));
  for (let i = 0; i <= n; i++) out.push(curve.getPointAt(i / n));
  for (let d = step; d <= extend; d += step) out.push(p1.clone().addScaledVector(t1, d));
  const st: Station[] = [];
  let s = 0;
  for (let i = 0; i < out.length; i++) {
    const a = out[Math.max(0, i - 1)]!;
    const b = out[Math.min(out.length - 1, i + 1)]!;
    const t = b.clone().sub(a).setY(0).normalize();
    if (i > 0) s += out[i]!.distanceTo(out[i - 1]!);
    st.push({ c: out[i]!, n: new THREE.Vector3(-t.z, 0, t.x), s, k: 0 });
  }
  // Curvature from the heading change over about 5 m either side.
  const w = 10;
  for (let i = 0; i < st.length; i++) {
    const a = st[Math.max(0, i - w)]!;
    const b = st[Math.min(st.length - 1, i + w)]!;
    const ha = Math.atan2(a.n.z, a.n.x);
    const hb = Math.atan2(b.n.z, b.n.x);
    let dh = hb - ha;
    while (dh > Math.PI) dh -= 2 * Math.PI;
    while (dh < -Math.PI) dh += 2 * Math.PI;
    st[i]!.k = b.s > a.s ? -dh / (b.s - a.s) : 0;
  }
  return st;
}

/**
 * A strip beside the centreline from offset a to offset b (metres, + to the right of travel), lifted above the path,
 * over the stations from i0 to i1. u runs across the strip, v along it, both in metres / tile. alpha: per-edge opacity
 * (for a soft trail edge).
 */
function strip(st: Station[], a: number, b: number, lift: number, tile: number, i0 = 0, i1 = st.length - 1, alpha?: [number, number]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = i0; i <= i1; i++) {
    const { c, n, s } = st[i]!;
    for (const [off, al] of [[a, alpha?.[0] ?? 1], [b, alpha?.[1] ?? 1]] as const) {
      pos.push(c.x + n.x * off, c.y + lift, c.z + n.z * off);
      uv.push(off / tile, s / tile);
      col.push(1, 1, 1, al);
    }
    if (i > i0) {
      const q = (i - i0) * 2;
      idx.push(q - 2, q, q - 1, q - 1, q, q + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (alpha) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Normals point up whichever way the strip was wound.
  const nr = g.getAttribute('normal');
  if (nr.count && nr.getY(0) < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2]!, idx[i + 1]!];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

/** Runs of stations where a test holds (for dashes and kerbs). */
function runs(st: Station[], test: (x: Station) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  st.forEach((x, i) => {
    if (test(x) && start < 0) start = i;
    if ((!test(x) || i === st.length - 1) && start >= 0) {
      const end = test(x) ? i : i - 1;
      if (end > start) out.push([start, end]);
      start = -1;
    }
  });
  return out;
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
  const me = new THREE.Mesh(g, m);
  me.receiveShadow = true;
  return me;
}

function PAINT(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: '#e9e8e2', roughness: 0.55, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  placeShader(m, false);
  return m;
}

/** Red and white kerb stripes, 1.2 m each along the road. */
function kerbTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c8211b';
  g.fillRect(0, 0, 4, 32);
  g.fillStyle = '#ecebe6';
  g.fillRect(0, 32, 4, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}

export function place(p: PlaceParams): Effect {
  if (!p.path) throw new Error('a place needs its path (from follow) before it is built');
  const st = stations(p.path, p.extend);
  const { width: W, shoulder: SH } = PLACE_KINDS[p.kind];
  const root = new THREE.Group();
  const h = W / 2;
  // The open ground: rough country beside a road or trail, mown grass round a track.
  const mid = st.reduce((acc, x) => acc.add(x.c), new THREE.Vector3()).multiplyScalar(1 / st.length);
  const groundSet = p.kind === 'track' ? 'lawn' : 'wild';
  const gmat = surface(groundSet);
  const disc = new THREE.CircleGeometry(p.radius, 128);
  disc.rotateX(-Math.PI / 2);
  // World-space UVs, metres / tile.
  const gp = disc.getAttribute('position');
  const guv = disc.getAttribute('uv');
  for (let i = 0; i < gp.count; i++) guv.setXY(i, (gp.getX(i) + mid.x) / LOOK[groundSet].tile, (gp.getZ(i) + mid.z) / LOOK[groundSet].tile);
  const ground = mesh(disc, gmat);
  ground.position.set(mid.x, -0.03, mid.z);
  root.add(ground);

  if (p.kind === 'trail') {
    const dirt = surface('dirt');
    root.add(mesh(strip(st, -h * 0.75, h * 0.75, 0, LOOK.dirt.tile), dirt));
    // Soft edges where the dirt gives way to the grass.
    const edge = surface('dirt', { transparent: true, vertexColors: true, depthWrite: false });
    root.add(mesh(strip(st, -h * 1.35, -h * 0.75, -0.001, LOOK.dirt.tile, 0, st.length - 1, [0, 1]), edge));
    root.add(mesh(strip(st, h * 0.75, h * 1.35, -0.001, LOOK.dirt.tile, 0, st.length - 1, [1, 0]), edge));
  } else {
    root.add(mesh(strip(st, -h, h, 0, LOOK.asphalt.tile), surface('asphalt')));
    const paint = PAINT();
    if (p.kind === 'road') {
      const g = surface('gravel');
      root.add(mesh(strip(st, -h - SH, -h, -0.008, LOOK.gravel.tile), g));
      root.add(mesh(strip(st, h, h + SH, -0.008, LOOK.gravel.tile), g));
      // Edge lines, and a dashed centre line (3 m dashes, 9 m gaps).
      for (const sgn of [-1, 1]) root.add(mesh(strip(st, sgn * (h - 0.3) - 0.06, sgn * (h - 0.3) + 0.06, 0.002, 1), paint));
      for (const [i0, i1] of runs(st, (x) => x.s % 12 < 3)) root.add(mesh(strip(st, -0.06, 0.06, 0.002, 1, i0, i1), paint));
    } else {
      for (const sgn of [-1, 1]) root.add(mesh(strip(st, sgn * (h - 0.1) - 0.08, sgn * (h - 0.1) + 0.08, 0.002, 1), paint));
      // Kerbs on both sides through the corners (tighter than 150 m), a little raised.
      const kmat = new THREE.MeshStandardMaterial({ map: kerbTexture(), roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      placeShader(kmat, false);
      kmat.map!.repeat.set(1, 1 / 2.4);
      for (const [i0, i1] of runs(st, (x) => Math.abs(x.k) > 1 / 150)) {
        const a = Math.max(0, i0 - 6);
        const b = Math.min(st.length - 1, i1 + 6);
        root.add(mesh(strip(st, h, h + 1.1, 0.004, 1, a, b), kmat));
        root.add(mesh(strip(st, -h - 1.1, -h, 0.004, 1, a, b), kmat));
      }
    }
  }
  const mats: THREE.Material[] = [];
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (m) mats.push(m);
  });
  return {
    root,
    update(_t, opacity) {
      for (const m of mats) {
        m.opacity = opacity;
        m.transparent = opacity < 1 || (m as THREE.MeshStandardMaterial).vertexColors === true;
      }
    },
  };
}
