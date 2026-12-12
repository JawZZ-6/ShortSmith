/**
 * Browser runtime. Exposes window.shortsmith = { load, renderFrame }.
 * Frame i is drawn at t = i / fps; nothing here reads the wall clock.
 * The 3D view renders to #gl (WebGL); #out (2D) gets the 3D frame plus captions and is what gets captured.
 */
import * as THREE from 'three';
import type { MechanismDef } from '../src/kit/types.ts';
import type { MaterialSlot } from '../src/kit/build/materials.ts';
import { applyKitMaterial, loadKitMaps } from './kit-materials.ts';
import { loadPlaceMaps, setPlaceMaps, setPlaceSky, sunlessSky } from './place.ts';
import { applyKit, registerKit, resetKits } from './kit.ts';
import { applyBikes, placeContactShadows, registerBike, resetBikes } from './bike.ts';
import { bikeMotion } from '../src/world/bike-path.ts';
import type { BikeRig } from '../src/world/rig.ts';
import { setupLights, updateLights } from './lights.ts';
import { applyReveals, occlusionScale, revealOpacity, setupReveals, updateReveals } from './reveal.ts';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { SimplexNoise } from 'three/examples/jsm/math/SimplexNoise.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import fontUrl from '@fontsource/noto-sans/files/noto-sans-latin-800-normal.woff2?url';
import { evaluateScene, type EvaluateContext, type FrameState } from '../src/runtime/evaluate.ts';
import { blurSampleTimes, focusDistanceAt } from '../src/runtime/camera-feel.ts';
import { drawOverlays } from './overlays.ts';
import { createEffect, type Effect } from './effects.ts';
import { activeAttach, attachOrder, sanitizeNodeName } from '../src/runtime/attach-pose.ts';
import type { Scene, Vec3, Word } from '../src/scene/schema.ts';
import type { PhysicsBake } from '../src/physics/track.ts';
import { CAPTION_FONT_FAMILY, PLACEMENT_Y, captionBox, drawCaptions, groupWords, type CaptionLine } from './captions.ts';
import { fitFrame } from '../src/runtime/frame-shot.ts';
import { measureFrame } from './measure.ts';
import type { FrameStats } from '../src/gate/types.ts';
import { pathLifts } from '../src/gate/rest.ts';

interface LoadedObject {
  root: THREE.Object3D;
  materials: THREE.Material[];
  baseOpacity: Map<THREE.Material, number>;
  mixer?: THREE.AnimationMixer;
  actions?: Map<string, THREE.AnimationAction>;
  /** A built-in effect (custom object): it handles its own time and fades. */
  effect?: Effect;
}

interface Runtime {
  scene: Scene;
  three: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  bokeh?: BokehPass;
  film?: ShaderPass;
  objects: Map<string, LoadedObject>;
  ctx: EvaluateContext;
  captions: CaptionLine[];
  out: CanvasRenderingContext2D;
  /** Motion-blur accumulation canvas. */
  accum: CanvasRenderingContext2D;
  /** Frames per second actually rendered (lower for drafts). */
  fps: number;
  /** Drafts skip motion blur. */
  noBlur: boolean;
  /** Objects with holds (attach), parents first. */
  holdOrder: string[];
}

export interface LoadOptions {
  fps?: number;
  noBlur?: boolean;
  /** Per asset ref, per clip: the distance one cycle covers (characters' meta.character), for matchSpeed. */
  strides?: Record<string, Record<string, number>>;
  /** Add the invisible shadow catcher (the scene has a key light and no ground of its own). */
  shadowCatcher?: boolean;
  /** Per kit object id: its mechanism definition (design 2026-12-10 §2). */
  kits?: Record<string, MechanismDef>;
  /** Kit material texture URLs by slot and map (downloaded at the asset step). */
  kitMaps?: Partial<Record<MaterialSlot, Record<'color' | 'normal' | 'roughness', string>>>;
  /** The studio HDRI that lights kit machines' reflections when the scene names no HDRI. */
  studioHdri?: string;
  /** Per bike object id: its installed bike's rig.json (J's world). */
  bikes?: Record<string, BikeRig>;
  /** J's-world places: texture set URLs by set and map, and the sky HDRI of the scene's place. */
  placeMaps?: Record<string, Record<'color' | 'normal' | 'roughness', string>>;
  placeSky?: { url: string; rotation: number; cap: number | null };
}

let rt: Runtime | null = null;
let aoPass: { pass: GTAOPass; strength: number } | null = null;

/** GTAOPass with a fixed-seed denoise pattern (the stock one seeds from Math.random), so frames repeat exactly. */
class SeededGTAOPass extends GTAOPass {
  _generateNoise(size = 64): THREE.DataTexture {
    let a = 0x9e3779b9;
    const random = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const simplex = new SimplexNoise({ random } as unknown as Math);
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < size; i++) {
      for (let j = 0; j < size; j++) {
        const k = (i * size + j) * 4;
        data[k] = (simplex.noise(i, j) * 0.5 + 0.5) * 255;
        data[k + 1] = (simplex.noise(i + size, j) * 0.5 + 0.5) * 255;
        data[k + 2] = (simplex.noise(i, j + size) * 0.5 + 0.5) * 255;
        data[k + 3] = (simplex.noise(i + size, j + size) * 0.5 + 0.5) * 255;
      }
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  }
}

/** Grain (seeded per frame index, so renders repeat exactly) and vignette, applied after tone mapping. */
const FILM_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    grain: { value: 0 },
    vignette: { value: 0 },
    warmth: { value: 0 },
    saturation: { value: 1 },
    contrast: { value: 1 },
    seed: { value: 0 },
    resolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float grain; uniform float vignette; uniform float seed; uniform vec2 resolution;
    uniform float warmth; uniform float saturation; uniform float contrast;
    varying vec2 vUv;
    float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423) + seed * 17.0); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      c.rgb *= vec3(1.0 + 0.18 * warmth, 1.0 + 0.03 * warmth, 1.0 - 0.22 * warmth);
      float l0 = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb = mix(vec3(l0), c.rgb, saturation);
      c.rgb = (c.rgb - 0.5) * contrast + 0.5;
      c.rgb = clamp(c.rgb, 0.0, 1.0);
      vec2 d = (vUv - 0.5) * vec2(resolution.x / resolution.y, 1.0);
      c.rgb *= 1.0 - vignette * smoothstep(0.2, 0.75, length(d));
      float n = hash(floor(vUv * resolution)) - 0.5;
      float luma = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb += n * grain * 0.16 * (1.0 - 0.6 * luma);
      gl_FragColor = c;
    }`,
};

const TONE: Record<string, THREE.ToneMapping> = {
  ACES: THREE.ACESFilmicToneMapping,
  AgX: THREE.AgXToneMapping,
  Neutral: THREE.NeutralToneMapping,
  None: THREE.NoToneMapping,
};

function webglRendererName(renderer: THREE.WebGLRenderer): string {
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  return String(name);
}

async function loadFont(): Promise<void> {
  const face = new FontFace(CAPTION_FONT_FAMILY, `url(${fontUrl})`, { weight: '800' });
  await face.load();
  document.fonts.add(face);
}

function requireUrl(assetUrls: Record<string, string>, ref: string): string {
  const url = assetUrls[ref];
  if (!url) throw new Error(`No URL for asset ${ref}`);
  return url;
}

async function load(
  scene: Scene,
  assetUrls: Record<string, string>,
  words?: Word[],
  physics?: PhysicsBake,
  opts: LoadOptions = {},
): Promise<{ webglRenderer: string }> {
  resetKits();
  resetBikes();
  aoPass = null;
  const { width, height } = scene.format;
  const glCanvas = document.getElementById('gl') as HTMLCanvasElement;
  const outCanvas = document.getElementById('out') as HTMLCanvasElement;
  outCanvas.width = width;
  outCanvas.height = height;

  const renderer = new THREE.WebGLRenderer({
    canvas: glCanvas,
    antialias: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = TONE[scene.post?.toneMapping ?? 'ACES'];
  renderer.toneMappingExposure = scene.environment.exposure;

  const three = new THREE.Scene();
  const env = scene.environment;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rot = THREE.MathUtils.degToRad(env.rotation);
  if (env.hdri) {
    let hdr: THREE.DataTexture;
    try {
      hdr = await new HDRLoader().loadAsync(requireUrl(assetUrls, env.hdri));
    } catch (err) {
      throw new Error(`Failed to load HDRI ${env.hdri}: ${(err as Error).message ?? err}`);
    }
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    three.environment = pmrem.fromEquirectangular(hdr).texture;
    three.background = env.background ? new THREE.Color(env.background) : hdr;
  } else {
    // Studio-style fallback lighting so objects never render with no light setup.
    three.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    three.background = new THREE.Color(env.background ?? '#202a38');
  }
  const kitMaps = opts.kitMaps ? await loadKitMaps(opts.kitMaps) : {};
  // Kit machines: a dark photo studio in the metal's reflections only, so the world around them keeps its own light.
  let studioEnv: THREE.Texture | null = null;
  if (opts.studioHdri) {
    let hdr: THREE.DataTexture;
    try {
      hdr = await new HDRLoader().loadAsync(opts.studioHdri);
    } catch (err) {
      throw new Error(`Failed to load the studio HDRI: ${(err as Error).message ?? err}`);
    }
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    studioEnv = pmrem.fromEquirectangular(hdr).texture;
  }
  // A place's sky: the background and the light, unless the scene names its own HDRI.
  if (opts.placeSky && !env.hdri) {
    let hdr: THREE.DataTexture;
    try {
      hdr = await new HDRLoader().loadAsync(opts.placeSky.url);
    } catch (err) {
      throw new Error(`Failed to load the place's sky: ${(err as Error).message ?? err}`);
    }
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    // A sky with a sun lights the place without it: the key light is that sun (see sunlessSky).
    three.environment = pmrem.fromEquirectangular(opts.placeSky.cap === null ? hdr : sunlessSky(hdr, opts.placeSky.cap)).texture;
    three.background = env.background ? new THREE.Color(env.background) : hdr;
    if (!env.background) setPlaceSky(hdr, rot + THREE.MathUtils.degToRad(opts.placeSky.rotation));
  }
  if (opts.placeMaps) setPlaceMaps(await loadPlaceMaps(opts.placeMaps));
  three.environmentIntensity = env.intensity ?? 1;
  const skyRot = opts.placeSky && !env.hdri ? THREE.MathUtils.degToRad(opts.placeSky.rotation) : 0;
  three.environmentRotation.set(0, rot + skyRot, 0);
  three.backgroundRotation.set(0, rot + skyRot, 0);
  if (env.fog) three.fog = new THREE.Fog(env.fog.color, env.fog.near, env.fog.far);

  // Objects. Each glb is fetched once and cloned per use.
  const gltfCache = new Map<string, Promise<GLTF>>();
  const loader = new GLTFLoader();
  const objects = new Map<string, LoadedObject>();
  const ctx: EvaluateContext = { clipDurations: {}, clips: {}, focusOffsets: {}, ...(physics ? { physics } : {}), ...(opts.bikes ? { bikes: opts.bikes } : {}) };
  for (const o of scene.objects) {
    if (o.custom) {
      const effect = createEffect(o.custom, o.params, height);
      effect.root.name = o.id;
      three.add(effect.root);
      objects.set(o.id, { root: effect.root, materials: [], baseOpacity: new Map(), effect });
      continue;
    }
    if (!o.asset && !o.kit) continue;
    const url = requireUrl(assetUrls, o.kit ? `kit:${o.id}` : o.asset!);
    let p = gltfCache.get(url);
    if (!p) {
      p = loader.loadAsync(url);
      gltfCache.set(url, p);
    }
    let gltf: GLTF;
    try {
      gltf = await p;
    } catch (err) {
      throw new Error(`Failed to load ${o.kit ? `the kit ${o.kit.type}` : `asset ${o.asset}`} for object "${o.id}": ${(err as Error).message ?? err}`);
    }
    const root = cloneSkinned(gltf.scene);
    root.name = o.id;
    const materials: THREE.Material[] = [];
    const baseOpacity = new Map<THREE.Material, number>();
    root.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      const own = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => m.clone());
      mesh.material = Array.isArray(mesh.material) ? own : own[0];
      for (const m of own) {
        if (o.kit) applyKitMaterial(m, kitMaps, studioEnv);
        materials.push(m);
        baseOpacity.set(m, m.opacity);
      }
    });
    // Aim point: the model's bounding-box centre (models are normalized with the pivot at the base).
    const box = new THREE.Box3().setFromObject(root);
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3());
      const s = o.transform.scale ?? 1;
      const sv = typeof s === 'number' ? [s, s, s] : s;
      ctx.focusOffsets![o.id] = [c.x * sv[0], c.y * sv[1], c.z * sv[2]] as Vec3;
    }
    let mixer: THREE.AnimationMixer | undefined;
    let actions: Map<string, THREE.AnimationAction> | undefined;
    if (o.animation) {
      mixer = new THREE.AnimationMixer(root);
      actions = new Map();
      ctx.clips![o.id] = {};
      for (const name of new Set([o.animation.clip, ...(o.animation.then ?? []).map((x) => x.clip)])) {
        const clip = THREE.AnimationClip.findByName(gltf.animations, name);
        if (!clip) throw new Error(`Asset ${o.asset} has no animation clip "${name}"`);
        const action = mixer.clipAction(clip);
        action.play();
        action.setEffectiveWeight(0);
        actions.set(name, action);
        const strideM = opts.strides?.[o.asset!]?.[name];
        ctx.clips![o.id][name] = { duration: clip.duration, ...(strideM ? { strideM } : {}) };
      }
      ctx.clipDurations![o.id] = ctx.clips![o.id][o.animation.clip].duration;
    }
    three.add(root);
    objects.set(o.id, { root, materials, baseOpacity, mixer, actions });
    if (o.kit) {
      const def = opts.kits?.[o.id];
      if (!def) throw new Error(`no mechanism definition for the kit object "${o.id}"`);
      registerKit(o.id, root, def, scene.mechanisms?.find((m) => m.object === o.id));
    }
    if (o.bike) {
      const rig = opts.bikes?.[o.id];
      if (!rig) throw new Error(`no rig for the bike object "${o.id}"`);
      registerBike(o.id, root, rig, bikeMotion(o), three);
    }
  }

  const casters = [...objects.values()].filter((x) => !x.effect).map((x) => x.root);
  const receivers = [...objects.values()].filter((x) => !!x.effect).map((x) => x.root);
  setupLights(three, renderer, scene, casters, receivers, !!opts.shadowCatcher);
  setupReveals(three, renderer, scene, objects, opts.kits);

  const camera = new THREE.PerspectiveCamera(35, width / height, 0.05, 2000);

  const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4, stencilBuffer: true });
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(1);
  composer.setSize(width, height);
  composer.addPass(new RenderPass(three, camera));
  if ((scene.post?.ao ?? 0) > 0 && !opts.noBlur) {
    // Ambient occlusion: parts darken where they meet. Skipped in drafts, which favour speed.
    const gtao = new SeededGTAOPass(three, camera, width, height);
    gtao.output = GTAOPass.OUTPUT.Default;
    gtao.blendIntensity = scene.post!.ao!;
    aoPass = { pass: gtao, strength: scene.post!.ao! };
    gtao.updateGtaoMaterial({ radius: 0.08, distanceExponent: 1, thickness: 1, scale: 1, samples: 16 });
    composer.addPass(gtao);
  }
  let bokeh: BokehPass | undefined;
  if (scene.post?.dof) {
    bokeh = new BokehPass(three, camera, { focus: 5, aperture: scene.post.dof.aperture, maxblur: scene.post.dof.maxblur });
    composer.addPass(bokeh);
  }
  if (scene.post?.bloom) {
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(width, height), scene.post.bloom, 0.4, 0.85));
  }
  composer.addPass(new OutputPass());
  let film: ShaderPass | undefined;
  const p = scene.post ?? { toneMapping: 'ACES' };
  const graded = (p.warmth ?? 0) !== 0 || (p.saturation ?? 1) !== 1 || (p.contrast ?? 1) !== 1;
  if ((p.grain ?? 0) > 0 || (p.vignette ?? 0) > 0 || graded) {
    film = new ShaderPass(FILM_SHADER);
    film.uniforms.grain.value = p.grain ?? 0;
    film.uniforms.vignette.value = p.vignette ?? 0;
    film.uniforms.warmth.value = p.warmth ?? 0;
    film.uniforms.saturation.value = p.saturation ?? 1;
    film.uniforms.contrast.value = p.contrast ?? 1;
    film.uniforms.resolution.value = new THREE.Vector2(width, height);
    composer.addPass(film);
  }

  await loadFont();
  const out = outCanvas.getContext('2d', { alpha: false })!;
  const accumCanvas = document.createElement('canvas');
  accumCanvas.width = width;
  accumCanvas.height = height;
  const accum = accumCanvas.getContext('2d', { alpha: false })!;
  rt = {
    scene,
    three,
    camera,
    renderer,
    composer,
    bokeh,
    film,
    objects,
    ctx,
    captions: groupWords(words ?? []),
    out,
    accum,
    fps: opts.fps ?? scene.format.fps,
    noBlur: opts.noBlur ?? false,
    holdOrder: attachOrder(scene),
  };
  resolveFrameShots();
  // Compile shaders up front so the first captured frame is not special.
  renderer.compile(three, camera);
  return { webglRenderer: webglRendererName(renderer) };
}

const MAX_FIT_POINTS = 60_000;

/** World points of an object as posed now (sampled), for fitting a frame shot. */
function worldPoints(root: THREE.Object3D): Vec3[] {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  let total = 0;
  root.traverse((n) => {
    const m = n as THREE.Mesh;
    if (m.isMesh && !n.userData.revealHelper && m.geometry.attributes.position) {
      meshes.push(m);
      total += m.geometry.attributes.position.count;
    }
  });
  const stride = Math.max(1, Math.ceil(total / MAX_FIT_POINTS));
  const out: Vec3[] = [];
  const v = new THREE.Vector3();
  for (const m of meshes) {
    const pos = m.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += stride) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      out.push([v.x, v.y, v.z]);
    }
  }
  if (!out.length) {
    const b = new THREE.Box3().setFromObject(root);
    if (!b.isEmpty()) for (let k = 0; k < 8; k++) out.push([k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z]);
  }
  return out;
}

/** Turns each frame shot into a static shot that fills the frame with its object, posed at the shot's start. */
function resolveFrameShots(): void {
  const r = rt!;
  if (!r.scene.camera.some((c) => c.type === 'frame')) return;
  const { width, height } = r.scene.format;
  const camera = r.scene.camera.map((c) => {
    if (c.type !== 'frame') return c;
    const o = r.objects.get(c.object);
    if (!o) throw new Error(`camera shot "${c.shot}" frames "${c.object}", which is not in the scene`);
    applyState(c.from);
    const captionY = c.clearCaptions && r.captions.length ? PLACEMENT_Y[r.scene.captions?.placement ?? 'lower'] : undefined;
    const fit = fitFrame({ points: worldPoints(o.root), angle: c.angle, elevation: c.elevation, fov: c.fov, aspect: width / height, fill: c.fill, captionY });
    const { object: _o, fill: _f, angle: _a, elevation: _e, clearCaptions: _c, ...rest } = c;
    return { ...rest, type: 'static' as const, position: fit.position, lookAt: fit.lookAt };
  });
  r.scene = { ...r.scene, camera };
}

/** Poses every object and the camera for time t. */
function applyState(t: number): FrameState {
  const { scene, camera, objects, ctx } = rt!;
  const state = evaluateScene(scene, t, ctx);
  updateReveals(t);
  if (aoPass) {
    aoPass.pass.blendIntensity = aoPass.strength * occlusionScale();
    aoPass.pass.enabled = aoPass.pass.blendIntensity > 0;
  }
  for (const [id, o] of objects) {
    const f = state.objects[id];
    o.root.position.fromArray(f.position);
    o.root.quaternion.fromArray(f.quaternion);
    o.root.scale.fromArray(f.scale);
    o.root.visible = f.opacity > 0.001;
    if (o.effect) {
      o.effect.update(t, f.opacity);
      if (f.opacity <= 0.001) o.root.visible = false;
    }
    for (const m of o.materials) {
      const base = o.baseOpacity.get(m) ?? 1;
      const ghost = revealOpacity(m);
      m.opacity = base * f.opacity * ghost;
      const fading = f.opacity * ghost < 0.999;
      if (m.transparent !== (fading || base < 1)) {
        m.transparent = fading || base < 1;
        m.needsUpdate = true;
      }
    }
    if (o.mixer && o.actions && f.clips) {
      for (const a of o.actions.values()) a.setEffectiveWeight(0);
      for (const c of f.clips) {
        const a = o.actions.get(c.clip);
        if (!a) continue;
        // Keep a hair inside the clip so the last key never wraps to the first.
        a.time = Math.min(c.time, a.getClip().duration - 1e-4);
        a.setEffectiveWeight(c.weight);
      }
      o.mixer.update(0);
    }
  }
  applyKit(t);
  applyBikes(t);
  applyHolds(t, state);
  applyReveals();
  placeContactShadows();
  updateLights();
  camera.position.fromArray(state.camera.position);
  camera.fov = state.camera.fov;
  camera.updateProjectionMatrix();
  camera.lookAt(new THREE.Vector3(...state.camera.target));
  camera.updateMatrixWorld();
  if (rt!.bokeh) (rt!.bokeh.uniforms as Record<string, THREE.IUniform>).focus.value = focusDistanceAt(scene, state, ctx, t);
  return state;
}

const _m = new THREE.Matrix4();
const _rel = new THREE.Matrix4();
const _off = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _rp = new THREE.Vector3();
const _rq = new THREE.Quaternion();
const ONE = new THREE.Vector3(1, 1, 1);

function findNode(root: THREE.Object3D, name: string | undefined, owner: string): THREE.Object3D {
  if (!name) return root;
  const n = root.getObjectByName(sanitizeNodeName(name));
  if (!n) throw new Error(`object "${owner}" has no node "${name}"`);
  return n;
}

/**
 * Holds (objects[].attach): an object rides on a node of another object. Its root is placed so that its childNode (or
 * its origin) sits on the parent's node, turned with it, shifted by offset/rotation; its own scale is kept. Applied
 * after every object is posed, parents before children, and written back to the frame state for overlays.
 */
function applyHolds(t: number, state: FrameState): void {
  const { scene, objects } = rt!;
  for (const id of rt!.holdOrder) {
    const o = scene.objects.find((x) => x.id === id)!;
    const a = activeAttach(o, t, scene.format.duration);
    if (!a) continue;
    const child = objects.get(id);
    const parent = objects.get(a.to);
    if (!child || !parent) continue;
    parent.root.updateMatrixWorld(true);
    findNode(parent.root, a.node, a.to).matrixWorld.decompose(_p, _q, _s);
    const r = (a.rotation ?? [0, 0, 0]).map((d) => THREE.MathUtils.degToRad(d)) as [number, number, number];
    _off.compose(new THREE.Vector3(...(a.offset ?? [0, 0, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), ONE);
    _m.compose(_p, _q, ONE).multiply(_off);
    _m.decompose(_p, _q, _s);
    if (a.childNode) {
      // Where the child's node sits in the child's own frame (with its current pose and scale).
      child.root.updateMatrixWorld(true);
      _rel.copy(child.root.matrixWorld).invert().multiply(findNode(child.root, a.childNode, id).matrixWorld);
      _rel.decompose(_rp, _rq, _s);
      _rp.multiply(child.root.scale);
      _q.multiply(_rq.invert());
      _p.sub(_rp.applyQuaternion(_q));
    }
    child.root.position.copy(_p);
    child.root.quaternion.copy(_q);
    child.root.updateMatrixWorld(true);
    const f = state.objects[id];
    if (f) {
      f.position = [_p.x, _p.y, _p.z];
      f.quaternion = [_q.x, _q.y, _q.z, _q.w];
    }
  }
}

/** Test and debugging aid: poses time t and returns world positions of objects or their named nodes. */
function inspect(t: number, queries: { object: string; node?: string }[]): Vec3[] {
  if (!rt) throw new Error('shortsmith.load() has not been called');
  applyState(t);
  return queries.map((q) => {
    const o = rt!.objects.get(q.object);
    if (!o) throw new Error(`unknown object "${q.object}"`);
    o.root.updateMatrixWorld(true);
    const v = findNode(o.root, q.node, q.object).getWorldPosition(new THREE.Vector3());
    return [v.x, v.y, v.z];
  });
}

/**
 * Draws frame i (t = i / fps). With a shutter, the 3D frame is the average of sub-frame samples (motion blur);
 * captions and overlays are drawn once, sharp, on top.
 */
async function renderFrame(i: number): Promise<void> {
  if (!rt) throw new Error('shortsmith.load() has not been called');
  const { scene, composer, out, accum, camera } = rt;
  const t = i / rt.fps;
  if (rt.film) rt.film.uniforms.seed.value = (i * 0.618034) % 1;
  const probe = evaluateScene(scene, t, rt.ctx).transition;
  let times = blurSampleTimes(scene, i, { fps: rt.fps, noBlur: rt.noBlur, motionCheck: rt.ctx });
  if (probe?.type === 'whip') {
    // A whip pan is a blur by nature: smear it even in drafts, across a full frame interval.
    const n = Math.max(times.length, 3 + Math.round(9 * probe.strength));
    const span = 1 / rt.fps;
    times = Array.from({ length: n }, (_, k) => Math.max(0, t + ((k + 0.5) / n - 0.5) * span));
  } else if (probe?.type === 'crossfade') {
    times = [t];
  }
  let state: FrameState | null = null;
  if (times.length === 1) {
    state = applyState(times[0]);
    const tr = state.transition;
    out.globalAlpha = 1;
    if (tr?.type === 'crossfade') {
      // The outgoing shot underneath, the incoming one fading in on top.
      const main = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov };
      setCamera(tr.other);
      composer.render(1 / rt.fps);
      out.drawImage(rt.renderer.domElement, 0, 0);
      camera.position.copy(main.position);
      camera.quaternion.copy(main.quaternion);
      camera.fov = main.fov;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      composer.render(1 / rt.fps);
      out.globalAlpha = tr.mix;
      out.drawImage(rt.renderer.domElement, 0, 0);
      out.globalAlpha = 1;
    } else {
      composer.render(1 / rt.fps);
      out.drawImage(rt.renderer.domElement, 0, 0);
    }
  } else {
    times.forEach((ts, k) => {
      applyState(ts);
      composer.render(1 / rt!.fps);
      accum.globalAlpha = 1 / (k + 1);
      accum.drawImage(rt!.renderer.domElement, 0, 0);
    });
    out.globalAlpha = 1;
    out.drawImage(accum.canvas, 0, 0);
    // Overlays anchor to objects where they are at the frame time.
    state = applyState(t);
  }
  if (state.transition?.type === 'dip' && state.transition.amount > 0) {
    out.globalAlpha = state.transition.amount;
    out.fillStyle = state.transition.color;
    out.fillRect(0, 0, out.canvas.width, out.canvas.height);
    out.globalAlpha = 1;
  }
  drawOverlays(out, scene, state, rt.camera, t, rt.ctx.focusOffsets as Record<string, [number, number, number]>, partPosition);
  drawCaptions(out, rt.captions, t, scene.captions);
}

const partWorld = new THREE.Vector3();
/** World position of a named part (node) of an object, as posed for the current frame. */
function partPosition(object: string, node: string): [number, number, number] | null {
  const n = rt?.objects.get(object)?.root.getObjectByName(sanitizeNodeName(node));
  if (!n) return null;
  n.updateWorldMatrix(true, false);
  return n.getWorldPosition(partWorld).toArray() as [number, number, number];
}

function setCamera(c: { position: [number, number, number]; target: [number, number, number]; fov: number }): void {
  const camera = rt!.camera;
  camera.position.fromArray(c.position);
  camera.fov = c.fov;
  camera.updateProjectionMatrix();
  camera.lookAt(new THREE.Vector3(...c.target));
  camera.updateMatrixWorld();
}

/**
 * Framing check: each visible object's box on screen at time t (fractions of the frame, y down), clipped, plus its
 * unclipped size, so the preview tool can tell subjects from backdrops. Star fields are skipped.
 */
function framing(t: number): { id: string; x0: number; x1: number; y0: number; y1: number; rawArea: number; surrounds: boolean }[] {
  if (!rt) throw new Error('shortsmith.load() has not been called');
  applyState(t);
  const { camera, scene, objects } = rt;
  camera.updateMatrixWorld();
  const out = [];
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const o of scene.objects) {
    if (o.custom === 'starfield') continue;
    const lo = objects.get(o.id);
    if (!lo || !lo.root.visible) continue;
    lo.root.updateMatrixWorld(true);
    box.setFromObject(lo.root);
    if (box.isEmpty()) continue;
    let surrounds = box.containsPoint(camera.position);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < 8; k++) {
      v.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
      v.applyMatrix4(camera.matrixWorldInverse);
      if (v.z > -camera.near) {
        surrounds = true;
        continue;
      }
      v.applyMatrix4(camera.projectionMatrix);
      const sx = (v.x + 1) / 2;
      const sy = (1 - v.y) / 2;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx);
      y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    if (!Number.isFinite(x0)) continue;
    const rawArea = (x1 - x0) * (y1 - y0);
    const c = (n: number) => Math.min(1, Math.max(0, n));
    out.push({ id: o.id, x0: c(x0), x1: c(x1), y0: c(y0), y1: c(y1), rawArea, surrounds });
  }
  return out;
}

/** Floating is by design while held, simulated, declared floating, bobbing, or lifted along a path. */
function exemptFromFloating(id: string, t: number): boolean {
  const { scene } = rt!;
  const o = scene.objects.find((x) => x.id === id);
  if (!o) return true;
  if (o.floats) return true;
  if (activeAttach(o, t, scene.format.duration)) return true;
  if (scene.physics?.bodies.some((b) => b.object === id)) return true;
  for (const m of o.motion ?? []) {
    if (m.type === 'bob') return true;
    if (m.type === 'path' && pathLifts(m.points)) return true;
  }
  return false;
}

/**
 * Quality gate: draws frame i as renderFrame does, then measures the subjects (by object id) in it: an ID pass for
 * their pixels, plus geometry for the floating test. The colour frame on #out is the normal frame.
 */
async function measure(i: number, subjects: string[]): Promise<FrameStats> {
  if (!rt) throw new Error('shortsmith.load() has not been called');
  await renderFrame(i);
  const t = i / rt.fps;
  const { scene, objects } = rt;
  const roots = subjects.flatMap((id) => {
    const o = objects.get(id);
    return o && !o.effect ? [{ id, root: o.root }] : [];
  });
  const supports = [...objects.values()].filter((o) => !o.effect).map((o) => o.root);
  return measureFrame(
    {
      three: rt.three,
      renderer: rt.renderer,
      camera: rt.camera,
      time: t,
      subjects: roots,
      supports,
      groundY: scene.lights?.ground?.y ?? 0,
      exempt: (id) => exemptFromFloating(id, t),
      captionBox: rt.captions.length ? captionBox(rt.out, rt.captions, t, scene.captions) : null,
    },
    rt.renderer.domElement,
  );
}

declare global {
  interface Window {
    shortsmith: { load: typeof load; renderFrame: typeof renderFrame; inspect: typeof inspect; framing: typeof framing; measure: typeof measure; ready: true };
  }
}
window.shortsmith = { load, renderFrame, inspect, framing, measure, ready: true };
