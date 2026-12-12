/**
 * Bakery page (spec §8): three.js work for the asset pipeline, run in an offline, isolated Chromium page.
 * Bundled as an IIFE (global `shortsmithBake`) and injected into about:blank; inputs and outputs are base64.
 * Nothing here reads the network: glTF side files arrive in memory and are served to the loader as blob URLs.
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { retargetClip } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { boneKey, clipNames, matchBones } from './rig-names.ts';
import { buildCharacter, RIG_PREFIX, type CharacterParams, type CharacterInfo } from './character.ts';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildEngine4t, type Detail } from '../src/kit/build/engine-4t.ts';
import type { MechanismDef } from '../src/kit/types.ts';

export const MAX_TEXTURE = 2048;

export interface ModelStats {
  height_m: number;
  width_m: number;
  depth_m: number;
  triangles: number;
}

/** A payload the bakery serves by URL instead of sending it as base64 (big models). */
const BLOB_ORIGIN = 'http://bakery.blob/';
const served = (s: string) => s.startsWith(BLOB_ORIGIN);

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ktx2: 'image/ktx2', bin: 'application/octet-stream' };

/** Loads a glTF, GLB or FBX (by the main file's extension) with its side files from memory. */
async function loadModel(main: string, files: Record<string, string>): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[]; fbx: boolean }> {
  if (/\.fbx$/i.test(main)) {
    const manager = blobManager(files);
    const bytes = fromB64(files[main] ?? '');
    if (!bytes.length) throw new Error(`main file "${main}" is missing`);
    const group = new FBXLoader(manager).parse(bytes.buffer, '');
    return { scene: group, animations: group.animations ?? [], fbx: true };
  }
  const gltf = await loadGltf(main, files);
  return { scene: gltf.scene, animations: gltf.animations, fbx: false };
}

function blobManager(files: Record<string, string>): THREE.LoadingManager {
  const urls = new Map<string, string>();
  for (const [name, b64] of Object.entries(files)) {
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    urls.set(name.replace(/\\/g, '/').split('/').pop()!.toLowerCase(), URL.createObjectURL(new Blob([fromB64(b64)], { type: MIME[ext] ?? 'application/octet-stream' })));
  }
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;
    // FBX files name textures by absolute paths of the artist's machine: match by file name.
    const key = decodeURI(url).replace(/\\/g, '/').split('/').pop()!.toLowerCase();
    return urls.get(key) ?? 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  });
  return manager;
}

async function loadGltf(main: string, files: Record<string, string>): Promise<GLTF> {
  const urls = new Map<string, string>();
  for (const [name, b64] of Object.entries(files)) {
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    urls.set(name.replace(/\\/g, '/'), served(b64) ? b64 : URL.createObjectURL(new Blob([fromB64(b64)], { type: MIME[ext] ?? 'application/octet-stream' })));
  }
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith('blob:') || url.startsWith('data:') || served(url)) return url;
    const key = decodeURI(url).replace(/^\.\//, '');
    const hit = urls.get(key);
    if (!hit) throw new Error(`glTF references "${key}", which was not provided`);
    return hit;
  });
  const src = files[main] ?? '';
  const mainBytes = served(src) ? new Uint8Array(await (await fetch(src)).arrayBuffer()) : fromB64(src);
  if (!mainBytes.length) throw new Error(`main file "${main}" is missing`);
  const loader = new GLTFLoader(manager);
  return loader.parseAsync(mainBytes.buffer, '');
}

function countTriangles(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const g = mesh.geometry;
    n += g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3;
  });
  return Math.round(n);
}

function statsOf(root: THREE.Object3D): ModelStats & { min: number[]; max: number[] } {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  if (box.isEmpty()) throw new Error(NO_MESH);
  const size = box.getSize(new THREE.Vector3());
  const r = (x: number) => Math.round(x * 10000) / 10000;
  return {
    height_m: r(size.y),
    width_m: r(size.x),
    depth_m: r(size.z),
    triangles: countTriangles(root),
    min: box.min.toArray().map(r),
    max: box.max.toArray().map(r),
  };
}

/** Wraps `root` so its pivot is the base centre (min y = 0, x/z centred), optionally rotated and scaled to a height. */
function normalizeObject(root: THREE.Object3D, opts: { targetHeight?: number; rotateY?: number }): THREE.Object3D {
  const inner = new THREE.Group();
  inner.name = 'normalized';
  inner.add(root);
  const spin = new THREE.Group();
  spin.rotation.y = THREE.MathUtils.degToRad(opts.rotateY ?? 0);
  spin.add(inner);
  const outer = new THREE.Group();
  outer.name = root.name || 'asset';
  outer.add(spin);
  outer.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(spin, true);
  if (box.isEmpty()) throw new Error(NO_MESH);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = opts.targetHeight && opts.targetHeight > 0 ? opts.targetHeight / Math.max(size.y, 1e-6) : 1;
  // spin is rotated, so offset it in outer space: position spin so the box's base centre lands at the origin.
  spin.position.set(-center.x, -box.min.y, -center.z);
  outer.scale.setScalar(scale);
  outer.updateMatrixWorld(true);
  return outer;
}

async function exportGlb(root: THREE.Object3D, animations: THREE.AnimationClip[]): Promise<ArrayBuffer> {
  const exporter = new GLTFExporter();
  const out = await exporter.parseAsync(root, { binary: true, maxTextureSize: MAX_TEXTURE, animations, onlyVisible: false });
  return out as ArrayBuffer;
}

export async function normalize(args: { main: string; files: Record<string, string>; targetHeight?: number; rotateY?: number }) {
  const model = await loadModel(args.main, args.files);
  let targetHeight = args.targetHeight;
  // FBX exports are usually in centimetres: a model taller than 10 "metres" without a height is taken as centimetres.
  if (model.fbx && !targetHeight) {
    const h = statsOf(model.scene).height_m;
    if (h > 10) targetHeight = h / 100;
  }
  // Exporters name clips "mixamo.com" or "Take 001": those take the file's name, and duplicates get a number.
  const names = clipNames(model.animations.map((c) => c.name), args.main);
  model.animations.forEach((clip, i) => (clip.name = names[i]));
  const root = normalizeObject(model.scene, { ...args, targetHeight });
  const glb = await exportGlb(root, model.animations);
  const { min: _min, max: _max, ...stats } = statsOf(root);
  return { glb: toB64(glb), stats, animations: model.animations.map((a) => a.name) };
}

const NO_MESH =
  'the model has no mesh, only bones or animation (an animation-only file). For Mixamo, download the FBX "With Skin"; ' +
  'to give its moves to a character, import it with its skin and use asset_retarget';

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

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<unknown>;

export async function procedural(args: { code: string; params: Record<string, unknown>; seed: number; targetHeight?: number }) {
  let fn: (...a: unknown[]) => Promise<unknown>;
  try {
    fn = new AsyncFunction('THREE', 'params', 'rng', `"use strict";\n${args.code}`);
  } catch (err) {
    throw new Error(`the procedural code does not compile: ${(err as Error).message}`);
  }
  let result: unknown;
  try {
    result = await fn(THREE, args.params ?? {}, mulberry32(args.seed));
  } catch (err) {
    throw new Error(`the procedural code threw: ${(err as Error).message}`);
  }
  if (!result || !(result as THREE.Object3D).isObject3D) {
    throw new Error('the procedural code must return a THREE.Object3D (e.g. a Mesh or Group)');
  }
  const root = normalizeObject(result as THREE.Object3D, { targetHeight: args.targetHeight });
  const glb = await exportGlb(root, (result as THREE.Object3D).animations ?? []);
  const { min: _min, max: _max, ...stats } = statsOf(root);
  return { glb: toB64(glb), stats };
}

export async function inspect(args: { glb: string }) {
  const gltf = await loadGltf('model.glb', { 'model.glb': args.glb });
  const s = statsOf(gltf.scene);
  let maxTexture = 0;
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const v of Object.values(m as unknown as Record<string, unknown>)) {
        const tex = v as THREE.Texture | null;
        if (tex && (tex as THREE.Texture).isTexture && tex.image) {
          const img = tex.image as { width?: number; height?: number };
          maxTexture = Math.max(maxTexture, img.width ?? 0, img.height ?? 0);
        }
      }
    }
  });
  return { ...s, maxTexture, animations: gltf.animations.map((a) => a.name) };
}

function makeRenderer(size: number): THREE.WebGLRenderer {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: false });
  r.setPixelRatio(1);
  r.setSize(size, size, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  return r;
}

function pngOf(renderer: THREE.WebGLRenderer): string {
  const url = renderer.domElement.toDataURL('image/png');
  return url.slice(url.indexOf(',') + 1);
}

export async function thumbnail(args: { glb?: string; hdr?: string; size?: number }) {
  const size = args.size ?? 512;
  const renderer = makeRenderer(size);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  try {
    if (args.hdr) {
      const url = served(args.hdr) ? args.hdr : URL.createObjectURL(new Blob([fromB64(args.hdr)]));
      const tex = await new HDRLoader().loadAsync(url);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      scene.background = tex;
      scene.environment = pmrem.fromEquirectangular(tex).texture;
      const geo = new THREE.SphereGeometry(0.5, 64, 32);
      const chrome = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.05 }));
      const matte = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0, roughness: 0.9 }));
      chrome.position.set(-0.6, 0, 0);
      matte.position.set(0.6, 0, 0);
      scene.add(chrome, matte);
      camera.fov = 50;
      camera.position.set(0, 0.35, 3.2);
      camera.lookAt(0, 0.1, 0);
    } else if (args.glb) {
      const gltf = await loadGltf('model.glb', { 'model.glb': args.glb });
      scene.add(gltf.scene);
      scene.background = new THREE.Color('#c7ccd4');
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      const key = new THREE.DirectionalLight(0xffffff, 1.2);
      key.position.set(3, 5, -4);
      scene.add(key);
      gltf.scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(gltf.scene, true);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const dist = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.1;
      // Models face -Z (meta.forward), so look from the front three-quarter side.
      const dir = new THREE.Vector3(0.75, 0.45, -1).normalize();
      camera.position.copy(sphere.center).addScaledVector(dir, dist);
      camera.near = dist / 100;
      camera.far = dist * 10;
      camera.updateProjectionMatrix();
      camera.lookAt(sphere.center);
    } else {
      throw new Error('thumbnail needs a glb or an hdr');
    }
    renderer.render(scene, camera);
    return pngOf(renderer);
  } finally {
    pmrem.dispose();
    renderer.dispose();
  }
}

export interface Card {
  png: string;
  title: string;
  badge: string;
  note: string;
}

const BADGE_COLORS: Record<string, string> = { reused: '#2e7d32', downloaded: '#1565c0', generated: '#ad1457', procedural: '#ef6c00', authored: '#6d4c41' };

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

export async function contactSheet(args: { cards: Card[]; title?: string }) {
  const cols = 3;
  const cardW = 360;
  const cardH = 450;
  const header = 110;
  const rows = Math.max(1, Math.ceil(args.cards.length / cols));
  const canvas = document.createElement('canvas');
  canvas.width = cols * cardW;
  canvas.height = header + rows * cardH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 40px sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(fitText(ctx, args.title ?? 'Assets', canvas.width - 60), 30, 30);
  for (const [i, card] of args.cards.entries()) {
    const x = (i % cols) * cardW + 20;
    const y = header + Math.floor(i / cols) * cardH;
    const bmp = await createImageBitmap(new Blob([fromB64(card.png)], { type: 'image/png' }));
    ctx.drawImage(bmp, x, y, 320, 320);
    ctx.fillStyle = BADGE_COLORS[card.badge] ?? '#555';
    ctx.font = 'bold 20px sans-serif';
    const bw = ctx.measureText(card.badge).width + 20;
    ctx.fillRect(x + 8, y + 8, bw, 32);
    ctx.fillStyle = '#fff';
    ctx.fillText(card.badge, x + 18, y + 14);
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(fitText(ctx, card.title, 320), x, y + 332);
    ctx.font = '18px sans-serif';
    ctx.fillStyle = '#b8c0cc';
    ctx.fillText(fitText(ctx, card.note, 320), x, y + 366);
  }
  const url = canvas.toDataURL('image/png');
  return url.slice(url.indexOf(',') + 1);
}

/**
 * A motion test of an animated model for the asset checkpoint: a turntable row (the first clip's first pose, turned
 * through 360°), then one row per clip with frames spread evenly over the clip. Same camera and scale everywhere, so
 * dead stops, freezes and stiff poses show up before the user approves the model.
 */
export async function motionStrip(args: { glb: string; size?: number; frames?: number; maxClips?: number; clips?: string[] }) {
  const size = args.size ?? 220;
  const n = Math.max(2, args.frames ?? 6);
  const gltf = await loadGltf('model.glb', { 'model.glb': args.glb });
  // The clips the shots will use, in that order, when named; otherwise the first few.
  const named = args.clips?.length ? args.clips.map((c) => gltf.animations.find((a) => a.name === c)).filter((a): a is THREE.AnimationClip => !!a) : [];
  const clips = named.length ? named.slice(0, args.maxClips ?? 6) : gltf.animations.slice(0, args.maxClips ?? 4);
  const renderer = makeRenderer(size);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#c7ccd4');
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(3, 5, -4);
  scene.add(key);
  const root = gltf.scene;
  scene.add(root);
  const mixer = new THREE.AnimationMixer(root);
  const pose = (clip: THREE.AnimationClip | undefined, t: number) => {
    mixer.stopAllAction();
    if (clip) {
      const a = mixer.clipAction(clip);
      a.reset();
      a.play();
      a.time = Math.min(t, Math.max(0, clip.duration - 1e-4));
      mixer.update(0);
    }
    root.updateMatrixWorld(true);
  };
  const timeAt = (clip: THREE.AnimationClip, k: number) => (clip.duration * k) / (n - 1);
  // One framing for every frame: the union of the model's extent over all sampled poses (a sphere, so turning fits).
  const box = new THREE.Box3();
  pose(clips[0], 0);
  box.expandByObject(root, true);
  for (const clip of clips) {
    for (let k = 0; k < n; k++) {
      pose(clip, timeAt(clip, k));
      box.expandByObject(root, true);
    }
  }
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  const dist = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.05;
  camera.position.copy(sphere.center).addScaledVector(new THREE.Vector3(0.45, 0.3, -1).normalize(), dist);
  camera.near = dist / 100;
  camera.far = dist * 10;
  camera.updateProjectionMatrix();
  camera.lookAt(sphere.center);

  const label = 26;
  const rows = 1 + clips.length;
  const canvas = document.createElement('canvas');
  canvas.width = n * size;
  canvas.height = rows * (size + label);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'top';
  const row = (r: number, title: string, draw: (k: number) => string) => {
    const y = r * (size + label);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 17px sans-serif';
    ctx.fillText(fitText(ctx, title, canvas.width - 16), 8, y + 4);
    for (let k = 0; k < n; k++) {
      const caption = draw(k);
      renderer.render(scene, camera);
      ctx.drawImage(renderer.domElement, k * size, y + label, size, size);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(k * size, y + label + size - 22, size, 22);
      ctx.fillStyle = '#ffffff';
      ctx.font = '14px sans-serif';
      ctx.fillText(caption, k * size + 6, y + label + size - 19);
    }
  };
  // The longest stretch in each clip where nothing moves more than 0.5 % of the model's size per 0.1 s: a freeze.
  const nodes: THREE.Object3D[] = [];
  root.traverse((o) => o !== root && nodes.push(o));
  const still = clips.map((clip) => {
    const step = 0.1;
    const limit = sphere.radius * 0.005;
    let prev: THREE.Vector3[] | null = null;
    let run = 0;
    let longest = 0;
    for (let t = 0; t <= clip.duration + 1e-6; t += step) {
      pose(clip, t);
      const cur = nodes.map((o) => o.getWorldPosition(new THREE.Vector3()));
      if (prev) {
        let moved = 0;
        for (let j = 0; j < cur.length; j++) moved = Math.max(moved, cur[j].distanceTo(prev[j]));
        run = moved < limit ? run + step : 0;
        longest = Math.max(longest, run);
      }
      prev = cur;
    }
    return Math.round(longest * 10) / 10;
  });
  try {
    row(0, clips.length ? 'Turntable (first pose of ' + clips[0].name + ')' : 'Turntable', (k) => {
      pose(clips[0], 0);
      root.rotation.y = (2 * Math.PI * k) / n;
      root.updateMatrixWorld(true);
      return Math.round((360 * k) / n) + '°';
    });
    root.rotation.y = 0;
    clips.forEach((clip, i) =>
      row(i + 1, clip.name + ' · ' + clip.duration.toFixed(2) + ' s' + (still[i] >= 0.5 ? ` · longest freeze ${still[i].toFixed(1)} s` : ''), (k) => {
        const t = timeAt(clip, k);
        pose(clip, t);
        return t.toFixed(2) + ' s';
      }),
    );
    const url = canvas.toDataURL('image/png');
    return {
      png: url.slice(url.indexOf(',') + 1),
      clips: clips.map((c, i) => ({ name: c.name, durationSec: Math.round(c.duration * 1000) / 1000, longestFreezeSec: still[i] })),
      allClips: gltf.animations.length,
    };
  } finally {
    pmrem.dispose();
    renderer.dispose();
  }
}

/** A procedural rigged character with its clips (see character.ts). */
export async function character(args: CharacterParams) {
  const { root, clips, info } = buildCharacter(args);
  const glb = await exportGlb(root, clips);
  const { min: _min, max: _max, ...stats } = statsOf(root);
  return { glb: toB64(glb), stats, animations: clips.map((c) => c.name), character: info };
}

function skinnedOf(root: THREE.Object3D, what: string): THREE.SkinnedMesh {
  let found: THREE.SkinnedMesh | undefined;
  root.traverse((o) => {
    if (!found && (o as THREE.SkinnedMesh).isSkinnedMesh) found = o as THREE.SkinnedMesh;
  });
  if (!found) throw new Error(`the ${what} model has no skinned mesh (it is not rigged)`);
  return found;
}

/** Height of the hips above the feet at rest, from the Hips bone and a foot bone (any Mixamo prefix). */
function legLength(mesh: THREE.SkinnedMesh): number {
  const bone = (n: string) => mesh.skeleton.bones.find((b) => boneKey(b.name) === n.toLowerCase());
  const hips = bone('Hips');
  const foot = bone('LeftFoot') ?? bone('RightFoot');
  if (!hips || !foot) return 1;
  mesh.skeleton.pose();
  mesh.updateMatrixWorld(true);
  return Math.max(1e-3, hips.getWorldPosition(new THREE.Vector3()).y - foot.getWorldPosition(new THREE.Vector3()).y);
}

/**
 * Copies clips from one Mixamo-named rig onto another (SkeletonUtils.retargetClip), scaling the hip motion by the ratio
 * of leg lengths. Returns the target model with the new clips added (replacing clips of the same name).
 */
export async function retarget(args: { source: string; target: string; clips: string[]; strides?: Record<string, number> }) {
  const src = await loadGltf('source.glb', { 'source.glb': args.source });
  const dst = await loadGltf('target.glb', { 'target.glb': args.target });
  const srcMesh = skinnedOf(src.scene, 'source');
  const dstMesh = skinnedOf(dst.scene, 'target');
  // Bones match by Mixamo joint name whatever the prefix ("mixamorig1:Hips" = "mixamorigHips"); other rigs are refused.
  const map = matchBones(dstMesh.skeleton.bones.map((b) => b.name), srcMesh.skeleton.bones.map((b) => b.name));
  const srcHip = [...map.values()].find((n) => boneKey(n) === 'hips')!;
  const ratio = legLength(dstMesh) / legLength(srcMesh);
  const made: THREE.AnimationClip[] = [];
  const durations: Record<string, number> = {};
  for (const name of args.clips) {
    const clip = src.animations.find((c) => c.name === name);
    if (!clip) throw new Error(`the source has no clip "${name}" (has: ${src.animations.map((c) => c.name).join(', ') || 'none'})`);
    const out = retargetClip(dstMesh, srcMesh, clip, { hip: srcHip, scale: ratio, fps: 30, getBoneName: (b: THREE.Bone) => map.get(b.name) } as Parameters<typeof retargetClip>[3]);
    // Without getBoneName, retargetClip matches no bones (it looks names up in options.names) and bakes the rest pose.
    // retargetClip names tracks ".bones[name].prop"; glTF needs node names.
    for (const tr of out.tracks) tr.name = tr.name.replace(/^\.bones\[([^\]]+)\]/, '$1');
    out.name = name;
    durations[name] = Math.round(clip.duration * 1000) / 1000;
    made.push(out);
  }
  dstMesh.skeleton.pose();
  const keep = dst.animations.filter((c) => !args.clips.includes(c.name));
  const animations = [...keep, ...made];
  const glb = await exportGlb(dst.scene, animations);
  const { min: _min, max: _max, ...stats } = statsOf(dst.scene);
  const strides: Record<string, number> = {};
  for (const [k, v] of Object.entries(args.strides ?? {})) strides[k] = Math.round(v * ratio * 1000) / 1000;
  return { glb: toB64(glb), stats, animations: animations.map((c) => c.name), strides, durations, legRatio: ratio };
}

export type { CharacterInfo };
export const ready = true;

/** A machine from the part kit (design 2026-12-10 §1): built from its definition, exported in its own frame (no normalization). */
export async function kit(args: { def: MechanismDef; detail: Detail }) {
  let root: THREE.Object3D;
  switch (args.def.type) {
    case 'engine-4t-single':
      root = buildEngine4t(args.def, args.detail);
      break;
    default:
      throw new Error(`unknown kit type "${args.def.type}"`);
  }
  root.updateMatrixWorld(true);
  const nodes: string[] = [];
  const nodeSizes: Record<string, [number, number, number]> = {};
  const nodeOrigins: Record<string, [number, number, number]> = {};
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const pos = new THREE.Vector3();
  root.traverse((o) => {
    if (!(o.name in args.def.rest)) return;
    nodes.push(o.name);
    box.setFromObject(o, true).getSize(size);
    nodeSizes[o.name] = [r(size.x), r(size.y), r(size.z)];
    o.getWorldPosition(pos);
    nodeOrigins[o.name] = [r(pos.x), r(pos.y), r(pos.z)];
  });
  const glb = await exportGlb(root, []);
  const { min: _min, max: _max, ...stats } = statsOf(root);
  return { glb: toB64(glb), stats, nodes, nodeSizes, nodeOrigins };
}
