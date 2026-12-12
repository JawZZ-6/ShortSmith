import { ensureKitAsset } from '../kit/library.ts';
import { groundRule, needsCatcher } from '../scene/lights.ts';
import { kitMaterialFiles, NEEDS_MATERIALS } from '../kit/textures.ts';
import { NEEDS_PLACES, PLACE_SKIES, placeMaterialFiles, SKY_SUNS } from '../world/places.ts';
import { PlaceParams } from '../scene/effects.ts';
import { kitMechanism } from '../kit/registry.ts';
import type { MechanismDef } from '../kit/types.ts';
import { BikeRigSchema, type BikeRig } from '../world/rig.ts';
import type { ScreenBox } from './framing.ts';
import type { FrameStats } from '../gate/types.ts';
import { createReadStream } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { readAsset } from '../library/read.ts';
import { assetIdOf, parseWordsFile, type Scene, type Word } from '../scene/schema.ts';
import { loadScene, resolveProjectFile } from '../scene/validate.ts';
import { ensurePhysics } from '../physics/store.ts';
import type { PhysicsBake } from '../physics/track.ts';
import { buildGuard } from '../version.ts';

export interface Renderer {
  scene: Scene;
  /** The baked physics (null when the scene has none). */
  physics: PhysicsBake | null;
  webglRenderer: string;
  isSoftware: boolean;
  warning?: string;
  /** PNG bytes of frame i (drawn at t = i / fps). */
  frame(i: number): Promise<Buffer>;
  /** World positions of objects or their named nodes (bones) at time t: for tests and debugging. */
  inspect(t: number, queries: { object: string; node?: string }[]): Promise<[number, number, number][]>;
  /** Each visible object's box on screen at time t (see render/framing.ts). */
  framing(t: number): Promise<ScreenBox[]>;
  /** Draws frame i and measures the given subjects in it, for the quality gate (see gate/types.ts). */
  measure(i: number, subjects: string[]): Promise<FrameStats>;
  close(): Promise<void>;
}

export interface OpenOptions {
  /** Use the GPU (default true; env SHORTSMITH_GPU=0 forces the software renderer). */
  gpu?: boolean;
  /** How long loading the scene in the page may take before giving up. */
  loadTimeoutMs?: number;
  /** How long one frame may take. */
  frameTimeoutMs?: number;
  /** A quick draft: half resolution, 15 fps, no motion blur. The returned scene carries the draft format. */
  draft?: boolean;
  /** The final render's size and frame rate, chosen by the user (ignored for drafts). The returned scene carries it. */
  output?: OutputChoice;
}

export const RESOLUTIONS = { '720p': 720, '1080p': 1080, '1440p': 1440, '4k': 2160 } as const;
export type Resolution = keyof typeof RESOLUTIONS;
export const FRAME_RATES = [24, 30, 60] as const;
export type FrameRate = (typeof FRAME_RATES)[number];
export interface OutputChoice {
  resolution: Resolution;
  fps: FrameRate;
}

/**
 * The scene at the chosen resolution and frame rate: the short side becomes 720/1080/1440/2160 pixels and the shape
 * (vertical 9:16 for Shorts) is kept. Captions, overlays and DOF scale with the canvas; timing is in seconds, so a
 * different frame rate changes only smoothness.
 */
export function outputFormat(scene: Scene, choice: OutputChoice): Scene {
  const { width, height } = scene.format;
  const k = RESOLUTIONS[choice.resolution] / Math.min(width, height);
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { ...scene, format: { ...scene.format, width: even(width), height: even(height), fps: choice.fps } };
}

/** Half resolution (kept even for H.264) at 15 fps. Captions, overlays and DOF scale with the canvas. */
export function draftFormat(scene: Scene): Scene {
  const even = (n: number) => Math.max(2, Math.round(n / 4) * 2);
  return { ...scene, format: { ...scene.format, width: even(scene.format.width), height: even(scene.format.height), fps: 15 } };
}

export const SOFTWARE_WARNING = 'Rendering on CPU (SwiftShader); expect slow renders. Check GPU drivers.';

const SOFTWARE_RENDERERS: [RegExp, string][] = [
  [/SwiftShader/i, 'SwiftShader'],
  [/Basic Render Driver|\bWARP\b/i, 'Microsoft Basic Render Driver'],
  [/llvmpipe/i, 'llvmpipe'],
  [/softpipe|Software/i, 'a software renderer'],
];

export function classifyRenderer(name: string): { isSoftware: boolean; warning?: string } {
  for (const [re, label] of SOFTWARE_RENDERERS) {
    if (re.test(name)) return { isSoftware: true, warning: `Rendering on CPU (${label}); expect slow renders. Check GPU drivers.` };
  }
  return { isSoftware: false };
}

const PAGE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'render-page');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
  '.png': 'image/png',
};

/** Chromium flags: ANGLE on D3D11 on Windows (hardware), ANGLE default elsewhere; SwiftShader when GPU is off. */
export function chromiumArgs(gpu: boolean): string[] {
  if (!gpu) return ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  return ['--enable-gpu', process.platform === 'win32' ? '--use-angle=d3d11' : '--use-angle=default', '--ignore-gpu-blocklist'];
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** Serves the built render page and only the asset files this scene references. */
async function startServer(files: Map<string, string>): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      let file: string | undefined = files.get(urlPath);
      if (!file) {
        const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
        const abs = path.resolve(PAGE_DIR, rel);
        if (abs.startsWith(PAGE_DIR + path.sep)) file = abs;
      }
      if (!file || !(await stat(file).then((s) => s.isFile()).catch(() => false))) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export async function openRenderer(projectId: string, opts: OpenOptions = {}): Promise<Renderer> {
  // Validation first: a missing or corrupt asset fails here, with its id and path, before any browser starts.
  const fullScene = await loadScene(projectId);
  const physics = await ensurePhysics(projectId, fullScene);
  const scene = opts.draft ? draftFormat(fullScene) : opts.output ? outputFormat(fullScene, opts.output) : fullScene;
  const gpu = opts.gpu ?? process.env.SHORTSMITH_GPU !== '0';

  try {
    await access(path.join(PAGE_DIR, 'index.html'));
  } catch {
    throw new Error(`Render page not built (${PAGE_DIR}). Run "npm run build:page".`);
  }
  buildGuard.check();

  const files = new Map<string, string>();
  const assetUrls: Record<string, string> = {};
  const strides: Record<string, Record<string, number>> = {};
  const refs = [...scene.objects.map((o) => o.asset), scene.environment.hdri].filter((r): r is string => !!r);
  // Kit machines: this computer's build of each (built on demand), and its mechanism definition for the page.
  const kits: Record<string, MechanismDef> = {};
  for (const o of scene.objects) {
    if (!o.kit) continue;
    const meta = await ensureKitAsset(o.kit.type, o.kit.params ?? {});
    const { modelPath } = await readAsset(meta.id);
    const url = `/assets/${meta.id}/${path.basename(modelPath)}`;
    files.set(url, modelPath);
    assetUrls[`kit:${o.id}`] = url;
    kits[o.id] = kitMechanism(o.kit.type, o.kit.params ?? {});
  }
  // Kit machines render only with their real materials (downloaded at the asset step), never flat.
  let kitMaps: Record<string, Record<string, string>> | undefined;
  let studioHdri: string | undefined;
  if (Object.keys(kits).length) {
    const mats = kitMaterialFiles();
    if (mats.missing.length) throw new Error(`${NEEDS_MATERIALS} (missing on this computer: ${mats.missing.join(', ')})`);
    kitMaps = {};
    for (const [slot, maps] of Object.entries(mats.slots)) {
      kitMaps[slot] = {};
      for (const [m, file] of Object.entries(maps)) {
        const url = `/materials/${slot}/${m}.jpg`;
        files.set(url, file);
        kitMaps[slot][m] = url;
      }
    }
    if (!scene.environment.hdri) {
      studioHdri = '/materials/studio.hdr';
      files.set(studioHdri, mats.hdri!);
    }
  }
  // J's-world bikes: each bike object's rig.json, measured by the prep recipe.
  const bikes: Record<string, BikeRig> = {};
  for (const o of scene.objects) {
    if (!o.bike || !o.asset) continue;
    const { modelPath } = await readAsset(assetIdOf(o.asset));
    try {
      bikes[o.id] = BikeRigSchema.parse(JSON.parse(await readFile(path.join(path.dirname(modelPath), 'rig.json'), 'utf8')));
    } catch {
      throw new Error(`"${o.asset}" is not a J's-world bike (no rig.json): install the bikes with world_install`);
    }
  }
  // J's-world places: their texture sets and the sky of the (first) place, downloaded by world_install.
  let placeMaps: Record<string, Record<string, string>> | undefined;
  let placeSky: { url: string; rotation: number; cap: number | null } | undefined;
  const placeObj = scene.objects.find((o) => o.custom === 'place');
  if (placeObj) {
    const mats = placeMaterialFiles();
    const pp = PlaceParams.parse(placeObj.params ?? {});
    if (mats.missing.length) throw new Error(`${NEEDS_PLACES} (missing on this computer: ${mats.missing.join(', ')})`);
    placeMaps = {};
    for (const [set, maps] of Object.entries(mats.sets)) {
      placeMaps[set] = {};
      for (const [m, file] of Object.entries(maps)) {
        const url = `/materials/place/${set}/${m}.jpg`;
        files.set(url, file);
        placeMaps[set][m] = url;
      }
    }
    placeSky = { url: '/materials/place/sky.hdr', rotation: pp.skyRotation, cap: SKY_SUNS[PLACE_SKIES[pp.kind][pp.sky]]!.cap };
    files.set(placeSky.url, mats.skies[PLACE_SKIES[pp.kind][pp.sky]]!);
  }
  for (const ref of new Set(refs)) {
    const id = assetIdOf(ref);
    const { meta, modelPath } = await readAsset(id);
    for (const [clip, c] of Object.entries(meta.character?.clips ?? {})) if (c.strideM) (strides[ref] ??= {})[clip] = c.strideM;
    const url = `/assets/${id}/${path.basename(modelPath)}`;
    files.set(url, modelPath);
    assetUrls[ref] = url;
  }
  let words: Word[] | undefined;
  if (scene.captions) {
    words = parseWordsFile(JSON.parse(await readFile(resolveProjectFile(projectId, scene.captions.source), 'utf8')));
  }

  const server = await startServer(files);
  let browser: Browser | undefined;
  const pageErrors: string[] = [];
  const cleanup = async () => {
    await browser?.close().catch(() => {});
    await server.close();
  };
  try {
    browser = await chromium.launch({ headless: true, args: chromiumArgs(gpu) });
    const context = await browser.newContext({
      viewport: { width: scene.format.width, height: scene.format.height },
      deviceScaleFactor: 1,
      serviceWorkers: 'block',
    });
    const page: Page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    // The page may only talk to our own server.
    await page.route('**/*', (route) =>
      route.request().url().startsWith(server.origin + '/') ? route.continue() : route.abort('blockedbyclient'),
    );
    const loadMs = opts.loadTimeoutMs ?? 30_000;
    await page.goto(`${server.origin}/index.html`, { timeout: loadMs });
    await page.waitForFunction(() => window.shortsmith?.ready === true, undefined, { timeout: loadMs });
    let webglRenderer: string;
    try {
      ({ webglRenderer } = await withTimeout(
        page.evaluate(
          ([s, u, w, ph, nb, st, k, c, km, sh, bk, pm, ps]) =>
            window.shortsmith.load(s, u, w, ph ?? undefined, { noBlur: nb, strides: st, kits: k, shadowCatcher: c, kitMaps: (km ?? undefined) as never, studioHdri: sh ?? undefined, bikes: bk, placeMaps: (pm ?? undefined) as never, placeSky: ps ?? undefined }),
          [scene, assetUrls, words, physics, !!opts.draft, strides, kits, needsCatcher(await groundRule(scene)), kitMaps ?? null, studioHdri ?? null, bikes, placeMaps ?? null, placeSky ?? null] as const,
        ),
        loadMs,
        'Loading the scene in the render page',
      ));
    } catch (err) {
      const extra = pageErrors.length ? ` (page errors: ${pageErrors.join('; ')})` : '';
      throw new Error(`${(err as Error).message.replace(/^page\.evaluate: (Error: )?/, '')}${extra}`);
    }
    const { isSoftware, warning } = classifyRenderer(webglRenderer);
    const frameMs = opts.frameTimeoutMs ?? 60_000;
    return {
      scene,
      physics: physics ?? null,
      webglRenderer,
      isSoftware,
      warning,
      async frame(i: number) {
        const dataUrl = await withTimeout(
          page.evaluate(async (n) => {
            await window.shortsmith.renderFrame(n);
            return (document.getElementById('out') as HTMLCanvasElement).toDataURL('image/png');
          }, i),
          frameMs,
          `Rendering frame ${i}`,
        );
        return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
      },
      async inspect(t, queries) {
        return withTimeout(page.evaluate(([tt, q]) => window.shortsmith.inspect(tt, q), [t, queries] as const), frameMs, 'Inspecting the scene');
      },
      async framing(t) {
        return withTimeout(page.evaluate((tt) => window.shortsmith.framing(tt), t), frameMs, 'Measuring the framing');
      },
      async measure(i, subjects) {
        return withTimeout(page.evaluate(([n, s]) => window.shortsmith.measure(n, s), [i, subjects] as const), frameMs, `Measuring frame ${i}`);
      },
      close: cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
