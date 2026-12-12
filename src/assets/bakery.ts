import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { chromiumArgs } from '../render/browser.ts';
import { buildGuard } from '../version.ts';
import type { MechanismDef } from '../kit/types.ts';

/**
 * The bakery: an offline, isolated Chromium page that runs the three.js side of the asset pipeline
 * (render-page/bake.ts). The context is offline, every request is aborted, DNS resolves nothing, and each call has
 * a time limit after which the browser is killed. Model-written procedural code only ever runs here.
 */
const BUNDLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'bake', 'bake.js');

export type Vec3 = [number, number, number];

export interface CharacterParams {
  heightM?: number;
  seed?: number;
  build?: 'slim' | 'average' | 'stocky';
  style?: 'human' | 'cartoon' | 'alien';
  antennae?: boolean;
  palette?: Partial<Record<'skin' | 'hair' | 'shirt' | 'pants' | 'shoes' | 'eyes', string>>;
}
export interface CharacterInfo {
  rig: 'mixamo';
  bones: string[];
  clips: Record<string, { durationSec: number; strideM?: number }>;
}
export interface KitBuild {
  glb: Buffer;
  stats: ModelStats;
  /** Contract node names found in the build. */
  nodes: string[];
  /** Per node: bounding-box size and world origin, in metres. */
  nodeSizes: Record<string, Vec3>;
  nodeOrigins: Record<string, Vec3>;
}

export interface ModelStats {
  height_m: number;
  width_m: number;
  depth_m: number;
  triangles: number;
}
export interface Inspection extends ModelStats {
  min: Vec3;
  max: Vec3;
  maxTexture: number;
  animations: string[];
}
export interface Card {
  png: Buffer;
  title: string;
  badge: string;
  note: string;
}

export interface Bakery {
  normalize(input: { main: string; files: Record<string, Buffer>; targetHeight?: number; rotateY?: number }): Promise<{
    glb: Buffer;
    stats: ModelStats;
    animations: string[];
  }>;
  procedural(code: string, params: Record<string, unknown>, seed: number, targetHeight?: number): Promise<{ glb: Buffer; stats: ModelStats }>;
  character(params: CharacterParams): Promise<{ glb: Buffer; stats: ModelStats; animations: string[]; character: CharacterInfo }>;
  retarget(input: { source: Buffer; target: Buffer; clips: string[]; strides?: Record<string, number> }): Promise<{
    glb: Buffer;
    stats: ModelStats;
    animations: string[];
    strides: Record<string, number>;
    durations: Record<string, number>;
  }>;
  inspect(glb: Buffer): Promise<Inspection>;
  /** Builds a kit machine from its definition (no normalization: the kit frame is kept). */
  kit(input: { def: MechanismDef; detail: 'low' | 'high' }): Promise<KitBuild>;
  thumbnail(input: { glb: Buffer } | { hdr: Buffer }, size?: number): Promise<Buffer>;
  contactSheet(cards: Card[], title?: string): Promise<Buffer>;
  /** Turntable + per-clip frame rows of an animated model (the asset checkpoint's motion test). */
  motionStrip(glb: Buffer, opts?: { size?: number; frames?: number; maxClips?: number; clips?: string[] }): Promise<{
    png: Buffer;
    clips: { name: string; durationSec: number; longestFreezeSec: number }[];
    allClips: number;
  }>;
  close(): Promise<void>;
}

/** Per-call time limit (env SHORTSMITH_BAKE_TIMEOUT_MS, default 60 s; procedural code gets at most 20 s). */
function callTimeout(): number {
  const n = Number(process.env.SHORTSMITH_BAKE_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 60_000;
}

const b64 = (b: Buffer) => b.toString('base64');
/** Payloads at least this big are served to the page by URL (see `ref` in openBakery). */
const BLOB_MIN_BYTES = 4_000_000;
const BLOB_ORIGIN = 'http://bakery.blob';
const unb64 = (s: string) => Buffer.from(s, 'base64');

export async function openBakery(opts: { gpu?: boolean } = {}): Promise<Bakery> {
  let bundle: string;
  try {
    bundle = await readFile(BUNDLE, 'utf8');
  } catch {
    throw new Error(`Bakery script not built (${BUNDLE}). Run "npm run build:page".`);
  }
  buildGuard.check();
  const gpu = opts.gpu ?? process.env.SHORTSMITH_GPU !== '0';
  const browser: Browser = await chromium.launch({
    headless: true,
    args: [...chromiumArgs(gpu), '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  let dead = false;
  const close = async () => {
    dead = true;
    await browser.close().catch(() => {});
  };
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: { width: 1080, height: 1080 } });
    await context.route('**/*', (route) => route.abort('blockedbyclient'));
    await context.routeWebSocket(/.*/, (ws) => ws.close());
    // Big models go to the page as a download from this process, not as one base64 string through the debugger
    // (a 124 MB garage as base64 crashed the page on onboard graphics, 2026-12-12).
    const served = new Map<string, Buffer>();
    let nextBlob = 0;
    await context.route(`${BLOB_ORIGIN}/**`, (route) => {
      const body = served.get(route.request().url());
      return body ? route.fulfill({ status: 200, body, headers: { 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' } }) : route.abort('blockedbyclient');
    });
    const ref = (b: Buffer): string => {
      if (b.length < BLOB_MIN_BYTES) return b64(b);
      const url = `${BLOB_ORIGIN}/${nextBlob++}`;
      served.set(url, b);
      return url;
    };
    const page: Page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"></body></html>');
    await page.addScriptTag({ content: bundle });
    await page.waitForFunction(() => (window as unknown as { shortsmithBake?: { ready?: boolean } }).shortsmithBake?.ready === true, undefined, {
      timeout: 15_000,
    });

    const call = async <T>(method: string, arg: unknown, ms = callTimeout()): Promise<T> => {
      if (dead) throw new Error('The bakery was closed (an earlier call timed out)');
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // A stuck page (e.g. an endless loop) cannot be interrupted: kill the browser.
          void close();
          reject(new Error(`The bakery ${method} call timed out after ${Math.round(ms / 1000)} s`));
        }, ms);
      });
      try {
        return await Promise.race([
          page.evaluate(
            ([m, a]) => (window as unknown as { shortsmithBake: Record<string, (x: unknown) => Promise<unknown>> }).shortsmithBake[m as string](a),
            [method, arg] as const,
          ) as Promise<T>,
          timeout,
        ]);
      } catch (err) {
        const msg = (err as Error).message.replace(/^page\.evaluate: (Error: )?/, '');
        throw new Error(msg.split('\n')[0]);
      } finally {
        clearTimeout(timer);
      }
    };

    return {
      async normalize(input) {
        const files = Object.fromEntries(Object.entries(input.files).map(([k, v]) => [k, b64(v)]));
        const r = await call<{ glb: string; stats: ModelStats; animations: string[] }>('normalize', {
          main: input.main,
          files,
          targetHeight: input.targetHeight,
          rotateY: input.rotateY,
        });
        return { glb: unb64(r.glb), stats: r.stats, animations: r.animations };
      },
      async procedural(code, params, seed, targetHeight) {
        const r = await call<{ glb: string; stats: ModelStats }>('procedural', { code, params, seed, targetHeight }, Math.min(callTimeout(), 20_000));
        return { glb: unb64(r.glb), stats: r.stats };
      },
      async character(params) {
        const r = await call<{ glb: string; stats: ModelStats; animations: string[]; character: CharacterInfo }>('character', params);
        return { ...r, glb: unb64(r.glb) };
      },
      async retarget(input) {
        const r = await call<{ glb: string; stats: ModelStats; animations: string[]; strides: Record<string, number>; durations: Record<string, number> }>('retarget', {
          source: b64(input.source),
          target: b64(input.target),
          clips: input.clips,
          strides: input.strides,
        });
        return { ...r, glb: unb64(r.glb) };
      },
      async kit(input) {
        const r = await call<Omit<KitBuild, 'glb'> & { glb: string }>('kit', input);
        return { ...r, glb: unb64(r.glb) };
      },
      async inspect(glb) {
        return call<Inspection>('inspect', { glb: ref(glb) }).finally(() => served.clear());
      },
      async thumbnail(input, size = 512) {
        const arg = 'glb' in input ? { glb: ref(input.glb), size } : { hdr: ref(input.hdr), size };
        return unb64(await call<string>('thumbnail', arg).finally(() => served.clear()));
      },
      async contactSheet(cards, title) {
        return unb64(await call<string>('contactSheet', { title, cards: cards.map((c) => ({ ...c, png: b64(c.png) })) }));
      },
      async motionStrip(glb, o = {}) {
        const r = await call<{ png: string; clips: { name: string; durationSec: number; longestFreezeSec: number }[]; allClips: number }>('motionStrip', { glb: ref(glb), ...o }).finally(() => served.clear());
        return { ...r, png: unb64(r.png) };
      },
      close,
    };
  } catch (err) {
    await close();
    throw err;
  }
}

export async function withBakery<T>(fn: (b: Bakery) => Promise<T>): Promise<T> {
  const bakery = await openBakery();
  try {
    return await fn(bakery);
  } finally {
    await bakery.close();
  }
}
