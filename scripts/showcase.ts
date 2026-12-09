/**
 * Builds the feature showcase clips (1080x1920, < 15 s each) into SHORTSMITH_HOME/showcase:
 *   node scripts/showcase.ts 03 [04 ...]   (no argument: every clip this script knows)
 * Each clip renders real scenes with the same renderer as render_video (project folders "showcase-*"), then ffmpeg
 * stacks or joins them and burns in labels. Free and local: procedural assets plus the library's HDRI.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { workspaceRoot } from '../src/config.ts';
import { importProcedural } from '../src/assets/importer.ts';
import { importCharacter, retargetAsset } from '../src/assets/character.ts';
import { listAssets } from '../src/library/write.ts';
import { createProject } from '../src/project/state.ts';
import { ffmpegPath } from '../src/render/encode.ts';
import { renderVideo } from '../src/render/video.ts';
import { setProjectStyle } from '../src/style/store.ts';
import { readFile } from 'node:fs/promises';
import { projectDir } from '../src/config.ts';

const run = promisify(execFile);
export const SHOWCASE = path.join(workspaceRoot(), 'showcase');
const FONT = 'C\\:/Windows/Fonts/arialbd.ttf';

/** A library asset made from procedural code once, found again by name on later runs. */
export async function procedural(name: string, code: string, heightM?: number): Promise<string> {
  const found = (await listAssets()).find((a) => a.name === name && a.source === 'procedural');
  if (found) return `lib:${found.id}`;
  const meta = await importProcedural({ name, tags: ['showcase'], code, seed: 1, heightM });
  return `lib:${meta.id}`;
}

/** A procedural character, built once and found again by name. */
export async function character(name: string, params: Parameters<typeof importCharacter>[0] extends infer P ? Omit<P & object, 'name' | 'tags'> : never): Promise<string> {
  const found = (await listAssets()).find((a) => a.name === name && a.source === 'procedural');
  if (found) return `lib:${found.id}`;
  const meta = await importCharacter({ name, tags: ['showcase'], ...params });
  return `lib:${meta.id}`;
}

export const FLOOR_CODE = `
const c = document.createElement('canvas'); c.width = c.height = 512;
const g = c.getContext('2d');
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#b9ae9f' : '#a99d8c'; g.fillRect(x * 64, y * 64, 64, 64); }
const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(4, 4);
const m = new THREE.Mesh(new THREE.BoxGeometry(params.size ?? 8, 0.02, params.size ?? 8), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
m.position.y = -0.01;
return m;`;
export const BALL_CODE = `return new THREE.Mesh(new THREE.SphereGeometry(0.15, 48, 32), new THREE.MeshStandardMaterial({ color: '#ff7a2f', roughness: 0.35 }));`;
export const blockCode = (color: string) =>
  `return new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshStandardMaterial({ color: '${color}', roughness: 0.5 }));`;

export async function hdri(): Promise<string> {
  const sky = (await listAssets()).find((a) => a.kind === 'hdri');
  if (!sky) throw new Error('No HDRI in the library: run npm run e2e once (it downloads a free Poly Haven sky).');
  return `lib:${sky.id}`;
}

/** Renders a scene in a fresh "showcase-<name>" project; returns the MP4 path. */
export async function renderScene(
  name: string,
  scene: Record<string, unknown>,
  files: Record<string, string> = {},
  style?: string,
  draft = false,
): Promise<string> {
  const { id } = await createProject(`showcase ${name}`);
  if (style) await setProjectStyle(id, style);
  const dir = projectDir(id);
  for (const [rel, from] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await copyFile(from, path.join(dir, rel));
  }
  await writeFile(path.join(dir, 'scene.json'), JSON.stringify(scene, null, 2));
  const t0 = Date.now();
  const out = await renderVideo(id, undefined, { draft });
  lastRenderSec = (Date.now() - t0) / 1000;
  console.log(`  rendered ${name}${draft ? ' (draft)' : ''} (${id}) in ${lastRenderSec.toFixed(0)} s on ${out.webglRenderer}`);
  return out.file;
}

/** Seconds the last renderScene call took. */
export let lastRenderSec = 0;

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\u2019").replace(/%/g, '\\%');
const label = (text: string, y: string, size = 44) =>
  `drawtext=fontfile='${FONT}':text='${esc(text)}':fontcolor=white:fontsize=${size}:borderw=4:bordercolor=black@0.85:x=(w-tw)/2:y=${y}`;

async function ffmpeg(args: string[]): Promise<void> {
  await run(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
}

const ENC = ['-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'];

/** Two 1080x960 videos, one above the other, each with a label at its top. Audio from the bottom one. */
export async function stack(top: string, topLabel: string, bottom: string, bottomLabel: string, out: string): Promise<void> {
  await ffmpeg([
    '-i', top, '-i', bottom,
    '-filter_complex',
    `[0:v]${label(topLabel, '40')}[a];[1:v]${label(bottomLabel, '40')}[b];[a][b]vstack=inputs=2[v]`,
    '-map', '[v]', '-map', '1:a?', ...ENC, out,
  ]);
}

/** Full-frame videos joined one after the other, each with its label. */
export async function join(parts: { file: string; label: string }[], out: string): Promise<void> {
  const inputs = parts.flatMap((p) => ['-i', p.file]);
  const chains = parts.map((p, i) => `[${i}:v]${label(p.label, '120', 54)},setsar=1[v${i}];[${i}:a]aresample=48000[a${i}]`);
  const concat = parts.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${parts.length}:v=1:a=1[v][a]`;
  await ffmpeg([...inputs, '-filter_complex', [...chains, concat].join(';'), '-map', '[v]', '-map', '[a]', ...ENC, out]);
}

/** A full-frame clip with one label. */
export async function labelled(file: string, text: string, out: string): Promise<void> {
  await ffmpeg(['-i', file, '-vf', label(text, '120', 54), ...ENC, out]);
}

// ---------------------------------------------------------------------------------------------------------------
// Clips

const half = (duration: number) => ({ width: 1080, height: 960, fps: 30, duration });

const full = (duration: number) => ({ width: 1080, height: 1920, fps: 30, duration });

async function dropScene(): Promise<Record<string, unknown>> {
  const floor = await procedural('showcase floor 2', FLOOR_CODE);
  const ball = await procedural('showcase ball', BALL_CODE);
  const colors = ['#e4572e', '#f3a712', '#29335c', '#1fa39a'];
  const blocks = await Promise.all(colors.map((c, i) => procedural(`showcase block ${i}`, blockCode(c))));
  const sky = await hdri();
  const drops: [number, number, number][] = [
    [0, 0.9, 0],
    [0.06, 1.5, 0.04],
    [-0.08, 2.1, -0.03],
    [0.2, 2.8, 0.06],
  ];
  const objects: Record<string, unknown>[] = [{ id: 'floor', asset: floor, transform: { position: [0, 0, 0] } }];
  const bodies: Record<string, unknown>[] = [];
  drops.forEach((p, i) => {
    objects.push({ id: `b${i}`, asset: blocks[i], transform: { position: p, rotation: [i * 17, i * 31, i * 11] } });
    bodies.push({ object: `b${i}`, type: 'dynamic', restitution: 0.25, friction: 0.7, angularVelocity: [i * 0.7, 0.5, -i * 0.4] });
  });
  objects.push({ id: 'ball', asset: ball, transform: { position: [-0.05, 3.2, 0.05] } });
  bodies.push({ object: 'ball', type: 'dynamic', collider: 'sphere', restitution: 0.75, start: 2.6, velocity: [0.15, 0, 0] });
  return {
    version: 1,
    format: full(8),
    environment: { hdri: sky, exposure: 1, rotation: 120 },
    objects,
    camera: [
      { shot: 's1', from: 0, to: 4.5, type: 'dolly', fromPos: [0, 1.1, 3.4], toPos: [0, 0.9, 2.8], lookAt: [0, 0.45, 0], fov: 35 },
      { shot: 's2', from: 4.5, to: 8, type: 'orbit', target: [0, 0.3, 0], distance: 2.2, height: 0.6, angle: 10, speed: 0.18, fov: 35 },
    ],
    physics: { bodies },
  };
}

async function clip02(): Promise<string> {
  const out = await renderScene('02 physics', await dropScene());
  const final = path.join(SHOWCASE, '02-physics-drop.mp4');
  await labelled(out, 'Physics: baked with Rapier', final);
  return final;
}

/** words.json of the Kokoro e2e run, cut to the first `sec` seconds (captions without audio). */
async function wordsUpTo(sec: number, file: string): Promise<string> {
  const src = path.join(workspaceRoot(), 'videos', 'e2e-rubber-duck-5', 'audio', 'words.json');
  const words = JSON.parse(await readFile(src, 'utf8')).words.filter((w: { end: number }) => w.end <= sec);
  await writeFile(file, JSON.stringify({ words }));
  return file;
}

async function clip04(): Promise<string> {
  const sky = await hdri();
  const words = await wordsUpTo(4.4, path.join(SHOWCASE, '.words-04.json'));
  const scene = {
    version: 1,
    format: full(4.5),
    environment: { hdri: sky, rotation: 120 },
    objects: [
      { id: 'pond', asset: 'lib:small-pond-04', transform: { position: [0, 0, 0] } },
      { id: 'duck', asset: 'lib:rubber-duck-toy-01', transform: { position: [0, -0.034, 0], rotation: [0, 35, 0] }, motion: [{ type: 'bob', amplitude: 0.014, period: 2.4 }] },
    ],
    camera: [{ shot: 's1', from: 0, to: 4.5, type: 'orbit', target: 'duck', distance: 1.1, height: 0.3, angle: 20, speed: 0.3 }],
    captions: { style: 'bold-center', source: 'audio/words.json' },
  };
  const parts = [];
  for (const style of ['natural', 'warm-film', 'neon-night']) {
    parts.push({ file: await renderScene(`04 ${style}`, scene, { 'audio/words.json': words }, style), label: `style: ${style}` });
  }
  const out = path.join(SHOWCASE, '04-style-presets.mp4');
  await join(parts, out);
  return out;
}

async function clip08Scene(): Promise<(feel: boolean) => Record<string, unknown>> {
  const floor = await procedural('showcase floor 2', FLOOR_CODE);
  const ball = await procedural('showcase ball', BALL_CODE);
  const block = await procedural('showcase block 2', blockCode('#29335c'));
  const sky = await hdri();
  const make = (feel: boolean) => ({
    version: 1,
    format: half(7),
    environment: { hdri: sky, exposure: 1, rotation: 120 },
    objects: [
      { id: 'floor', asset: floor, transform: { position: [0, 0, 0] } },
      { id: 'duck', asset: 'lib:rubber-duck-toy-01', transform: { position: [-0.12, 0, 0.55], rotation: [0, 25, 0] } },
      { id: 'block', asset: block, transform: { position: [0.35, 0, -1.6], rotation: [0, 20, 0] } },
      {
        id: 'ball',
        asset: ball,
        transform: { position: [-1.6, 0, -0.4] },
        motion: [
          { type: 'path', points: [[0, 0.05, 0], [1.6, 0.35, 0], [3.2, 0.05, 0]], from: 0.8, to: 1.4, ease: 'linear' },
          { type: 'path', points: [[3.2, 0.05, 0], [1.6, 0.35, -0.3], [0, 0.05, 0]], from: 4.6, to: 5.2, ease: 'linear' },
        ].slice(0, 1),
      },
    ],
    camera: [
      { shot: 's1', from: 0, to: 7, type: 'static', position: [0, 0.32, 1.55], lookAt: [0, 0.12, 0], fov: 40, ...(feel ? { handheld: 0.8 } : {}) },
    ],
    post: feel
      ? {
          shutter: 270,
          motionBlurSamples: 10,
          dof: { focus: [{ at: 0, target: 'duck' }, { at: 2.6, target: 'block', pull: 0.9 }, { at: 5, target: 'duck', pull: 0.6 }], aperture: 0.012, maxblur: 0.014 },
        }
      : { shutter: 0 },
  });
  return make;
}

async function clip08(): Promise<string> {
  const make = await clip08Scene();
  const plain = await renderScene('08 plain', make(false));
  const feel = await renderScene('08 feel', make(true));
  const out = path.join(SHOWCASE, '08-motion-blur-focus.mp4');
  await stack(plain, 'WITHOUT: sharp, locked off', feel, 'WITH: motion blur, focus pulls, handheld', out);
  return out;
}

async function clip09(): Promise<string> {
  const sky = await hdri();
  const out = await renderScene(
    '09 graphics',
    {
      version: 1,
      format: full(9),
      environment: { hdri: sky, exposure: 0.95, rotation: 120 },
      objects: [
        { id: 'pond', asset: 'lib:small-pond-04', transform: { position: [0, 0, 0] } },
        { id: 'duck', asset: 'lib:rubber-duck-toy-01', transform: { position: [0, -0.034, 0], rotation: [0, 35, 0] }, motion: [{ type: 'bob', amplitude: 0.014, period: 2.4 }] },
      ],
      camera: [
        { shot: 's1', from: 0, to: 4.5, type: 'dolly', fromPos: [0.2, 0.35, 1.6], toPos: [0.1, 0.25, 1.1], lookAt: 'duck', fov: 35 },
        { shot: 's2', from: 4.5, to: 9, type: 'orbit', target: 'duck', distance: 1.3, height: 0.35, angle: 30, speed: 0.22, fov: 35 },
      ],
      overlays: [
        { type: 'counter', from: 0, to: 1992, anchor: { screen: [0.5, 0.17] }, start: 0.3, end: 4.3, countEnd: 2.2 },
        { type: 'label', text: 'Rubber duck', anchor: { object: 'duck' }, shift: [0.12, -0.16], start: 1.0, end: 4.3 },
        { type: 'circle', anchor: { object: 'duck' }, radius: 0.24, start: 4.8, end: 8.6 },
        { type: 'arrow', from: { screen: [0.15, 0.82] }, to: { object: 'duck', offset: [0, 0.05, 0] }, start: 5.2, end: 8.6 },
        { type: 'text', text: '28,800 toys lost at sea', anchor: { screen: [0.5, 0.86] }, enter: 'type', start: 5.6, end: 8.8 },
      ],
    },
    {},
    'storybook',
  );
  const final = path.join(SHOWCASE, '09-onscreen-graphics.mp4');
  await labelled(out, 'On-screen graphics', final);
  return final;
}

async function clip03(): Promise<string> {
  const floor = await procedural('showcase floor 2', FLOOR_CODE);
  const ball = await procedural('showcase ball', BALL_CODE);
  const block = await procedural('showcase block teal', blockCode('#1fa39a'));
  const sky = await hdri();
  const make = (principles: boolean) => {
    const p = <T,>(on: T, off: T) => (principles ? on : off);
    return {
      version: 1,
      format: half(7),
      environment: { hdri: sky, exposure: 1, rotation: 120 },
      objects: [
        { id: 'floor', asset: floor, transform: { position: [0, 0, 0] } },
        {
          id: 'ball',
          asset: ball,
          transform: { position: [-0.6, 0, 0.3] },
          motion: [
            { type: 'path', points: [[0, 0, 0], [0.6, 0.6, 0], [1.2, 0, 0]], from: 0.6, to: 1.6, ease: p('inOut', 'inOut'), ...p({ anticipation: 0.08 }, {}) },
            ...p(
              [
                { type: 'squash', at: 0.35, amount: 0.3, duration: 0.3 },
                { type: 'squash', at: 1.6, amount: 0.4, duration: 0.45 },
              ],
              [],
            ),
          ],
        },
        {
          id: 'block',
          asset: block,
          transform: { position: [-1.7, 0, -0.5] },
          motion: [
            { type: 'path', points: [[0, 0, 0], [1.6, 0, 0]], from: 2.4, to: 3.4, ease: p('out', 'inOut'), ...p({ overshoot: 0.12, followThrough: 14 }, {}) },
          ],
        },
        {
          id: 'pop',
          asset: block,
          transform: { position: [0.55, 0, -0.9], rotation: [0, 25, 0] },
          motion: [
            { type: 'scale', from: 0.001, to: 1, start: 4.6, end: 5.3, ease: p('backOut', 'inOut') },
            ...p([{ type: 'wobble', amplitude: 7, frequency: 4, axis: 'all', start: 5.2, decay: 3, seed: 2 }], []),
          ],
        },
      ],
      camera: [{ shot: 's1', from: 0, to: 7, type: 'static', position: [0, 0.7, 2.6], lookAt: [0, 0.2, -0.2], fov: 36 }],
      post: { toneMapping: 'ACES' },
    };
  };
  const without = await renderScene('03 without', make(false));
  const withP = await renderScene('03 with', make(true));
  const out = path.join(SHOWCASE, '03-animation-principles.mp4');
  await stack(without, 'WITHOUT: plain ease in-out', withP, 'WITH: squash, overshoot, follow-through', out);
  return out;
}

async function clip07(): Promise<string> {
  const scene = await dropScene();
  scene.audio = {
    ambience: { sound: 'ambience-wind', gain: -22 },
    sfx: [
      { sound: 'whoosh-fast', atShot: 's2', offset: -0.2, gain: -4 },
      { sound: 'pop', at: 5.3, gain: -6 },
    ],
    impacts: { minSpeed: 0.4, sound: 'impact-wood' },
  };
  scene.overlays = [{ type: 'label', text: 'every hit has a sound', anchor: { object: 'b0' }, start: 5.3, end: 7.6, size: 1.1 }];
  const out = await renderScene('07 sound', scene);
  const final = path.join(SHOWCASE, '07-sound-design.mp4');
  await labelled(out, 'Sound: impacts from physics, whoosh, wind', final);
  return final;
}

async function clip10(): Promise<string> {
  const make = await clip08Scene();
  const draft = await renderScene('10 draft', make(true), {}, undefined, true);
  const draftSec = lastRenderSec;
  const final = await renderScene('10 final', make(true));
  const finalSec = lastRenderSec;
  // The draft is 540x480 at 15 fps: scale it up (nearest) so its softness is visible next to the final.
  const up = path.join(path.dirname(draft), 'draft-up.mp4');
  await ffmpeg(['-i', draft, '-vf', 'scale=1080:960:flags=neighbor,fps=30', ...ENC, up]);
  const out = path.join(SHOWCASE, '10-draft-vs-final.mp4');
  await stack(up, `DRAFT: half res, 15 fps, no blur (${draftSec.toFixed(0)} s)`, final, `FINAL: full res, 30 fps, blur (${finalSec.toFixed(0)} s)`, out);
  return out;
}

/** A runner and a walker, legs matched to their paths (matchSpeed), then the runner stops and waves. */
export async function clip06Scene(): Promise<Record<string, unknown>> {
  const floor = await procedural('showcase floor 30', FLOOR_CODE.replace('params.size ?? 8, 0.02, params.size ?? 8', '30, 0.02, 30').replace('tex.repeat.set(4, 4)', 'tex.repeat.set(15, 15)'));
  const runner = await character('showcase runner 2', { heightM: 1.75, seed: 7, palette: { shirt: '#e4572e', pants: '#29335c', shoes: '#f2f2f2' } });
  const walker = await character('showcase walker 2', { heightM: 1.65, seed: 12, build: 'stocky', palette: { shirt: '#1fa39a' } });
  const sky = await hdri();
  return {
    version: 1,
    format: full(8),
    environment: { hdri: sky, exposure: 1, rotation: 200 },
    objects: [
      { id: 'floor', asset: floor, transform: { position: [0, 0, 0] } },
      {
        id: 'runner',
        asset: runner,
        transform: { position: [0, 0, 0] },
        motion: [{ type: 'path', points: [[-7, 0, -1], [-2, 0, -1.6], [2.5, 0, -0.8], [4, 0, 1]], from: 0.8, to: 4.4, ease: 'inOut', orient: true }],
        animation: { clip: 'Idle', then: [{ clip: 'Run', at: 0.65, matchSpeed: true }, { clip: 'Wave', at: 4.45 }] },
      },
      {
        id: 'walker',
        asset: walker,
        transform: { position: [0, 0, 0] },
        motion: [{ type: 'path', points: [[-5, 0, -6], [4, 0, -6.5]], from: 0, to: 8, ease: 'linear', orient: true }],
        animation: { clip: 'Walk', matchSpeed: true },
      },
    ],
    camera: [
      { shot: 's1', from: 0, to: 4.6, type: 'follow', target: 'runner', offset: [0.8, 1.6, 6.5], fov: 35 },
      { shot: 's2', from: 4.6, to: 8, type: 'dolly', fromPos: [4.6, 1.5, 5.2], toPos: [4.3, 1.4, 4.4], lookAt: [4, 1.15, 1], fov: 35 },
    ],
  };
}

/** A clip retargeted: the adult's Jump and Wave copied onto a child and a tall, stocky adult, all three in sync. */
async function clip05(): Promise<string> {
  const floor = await procedural('showcase floor 30', FLOOR_CODE.replace('params.size ?? 8, 0.02, params.size ?? 8', '30, 0.02, 30').replace('tex.repeat.set(4, 4)', 'tex.repeat.set(15, 15)'));
  const adult = await character('showcase adult', { heightM: 1.75, seed: 3, palette: { shirt: '#f3a712' } });
  const kid = await character('showcase kid', { heightM: 1.2, seed: 5, build: 'slim', palette: { shirt: '#1fa39a' } });
  const tall = await character('showcase tall', { heightM: 1.95, seed: 8, build: 'stocky', palette: { shirt: '#7a4ec7' } });
  const copy = async (target: string, name: string) => {
    const found = (await listAssets()).find((a) => a.name === name);
    if (found) return `lib:${found.id}`;
    const meta = await retargetAsset({ sourceId: adult.slice(4), targetId: target.slice(4), clips: ['Jump', 'Wave'], name });
    return `lib:${meta.id}`;
  };
  const kidR = await copy(kid, 'showcase kid retargeted 2');
  const tallR = await copy(tall, 'showcase tall retargeted 2');
  const sky = await hdri();
  const anim = { clip: 'Idle', then: [{ clip: 'Jump', at: 0.8, loop: false }, { clip: 'Wave', at: 2.6 }] };
  const person = (id: string, asset: string, x: number) => ({ id, asset, transform: { position: [x, 0, 0], rotation: [0, 180, 0] }, animation: anim });
  const scene = {
    version: 1,
    format: full(6),
    environment: { hdri: sky, exposure: 1, rotation: 60 },
    objects: [{ id: 'floor', asset: floor, transform: { position: [0, 0, 0] } }, person('kid', kidR, -0.72), person('adult', adult, 0), person('tall', tallR, 0.82)],
    camera: [{ shot: 's1', from: 0, to: 6, type: 'dolly', fromPos: [0.05, 1.35, 8.8], toPos: [0.05, 1.3, 8.1], lookAt: [0.05, 1.0, 0], fov: 35 }],
    overlays: [
      { type: 'label', text: 'source clip', anchor: { object: 'adult', offset: [0, 2.05, 0] }, start: 0.3, end: 5.6 },
      { type: 'label', text: 'retargeted', anchor: { object: 'kid', offset: [0, 1.45, 0] }, start: 0.3, end: 5.6 },
      { type: 'label', text: 'retargeted', anchor: { object: 'tall', offset: [0, 2.2, 0] }, start: 0.3, end: 5.6 },
    ],
  };
  const out = await renderScene('05 retarget', scene);
  const final = path.join(SHOWCASE, '05-retargeted-clips.mp4');
  await labelled(out, 'One clip, three bodies (asset_retarget)', final);
  return final;
}

async function clip06(): Promise<string> {
  const out = await renderScene('06 runner', await clip06Scene());
  const final = path.join(SHOWCASE, '06-procedural-runner.mp4');
  await labelled(out, 'Rigged characters: legs match the path', final);
  return final;
}

export const CLIPS: Record<string, () => Promise<string>> = { '05': clip05, '06': clip06, '02': clip02, '03': clip03, '04': clip04, '08': clip08, '09': clip09, '07': clip07, '10': clip10 };

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('showcase.ts')) {
  await mkdir(SHOWCASE, { recursive: true });
  const wanted = process.argv.slice(2);
  for (const key of wanted.length ? wanted : Object.keys(CLIPS)) {
    const fn = CLIPS[key];
    if (!fn) throw new Error(`Unknown clip ${key} (known: ${Object.keys(CLIPS).join(', ')})`);
    console.log(`clip ${key}…`);
    console.log(`  → ${await fn()}`);
  }
}
