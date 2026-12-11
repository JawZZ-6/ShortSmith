/**
 * Craft end-to-end run through the real MCP server: node scripts/e2e-craft.ts
 *
 * Like scripts/e2e.ts (stands in for the user, answers every approval "yes"), but exercises the craft features in one
 * short: the free Kokoro voice, a style preset, baked physics with impact sounds, a whoosh and an ambience bed, a
 * procedural rigged character that runs (legs matched to its path) and waves, on-screen callouts, motion blur, a focus
 * pull, captions, a draft render and the final render. Nothing paid and nothing downloaded except the Kokoro voice on
 * its first run; the sky is the library's Poly Haven HDRI (run npm run e2e once first). Prints the MP4 paths at the end.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
env.SHORTSMITH_TTS = process.argv.includes('--fake-voice') ? 'fake' : 'kokoro';
env.SHORTSMITH_TEXT_TO_3D = 'fake';
env.SHORTSMITH_BUDGET_USD = '0';
delete env.ELEVENLABS_API_KEY;
delete env.MESHY_API_KEY;

const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(repo, 'bin', 'shortsmith-mcp.js')], env, stderr: 'inherit' });
const client = new Client({ name: 'shortsmith-e2e-craft', version: '0' }, { capabilities: { elicitation: { form: {} } } });
client.setRequestHandler(ElicitRequestSchema, async (req) => {
  console.log(`  [user prompt] ${req.params.message} → yes`);
  return { action: 'accept', content: { approve: true } };
});
await client.connect(transport);

const LONG = { timeout: 30 * 60_000, resetTimeoutOnProgress: true };
async function call<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
  const t0 = performance.now();
  const res = await client.callTool({ name, arguments: args }, undefined, LONG);
  const text = (res.content as { type: string; text: string }[]).map((c) => c.text).join('\n');
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  if (res.isError) throw new Error(`${name} failed (${secs} s): ${text}`);
  console.log(`${name} (${secs} s): ${text.length > 400 ? text.slice(0, 400) + '…' : text}`);
  return JSON.parse(text) as T;
}
const approve = (id: string, step: string) => call('approve_step', { id, step });

// 1. Style and script
const { id } = await call<{ id: string }>('project_create', { name: 'e2e craft' });
await call('style_list', {});
await call('project_set_style', { id, style: 'natural' });
const script =
  'Four blocks drop onto the floor, and every hit makes its own sound. ' +
  'Then Maya sprints in, slows down, and stops right beside them. ' +
  'Her steps match the ground, so her feet never slide. Made for free, on one laptop.';
await call('save_script', { id, text: script });
await approve(id, 'script');

// 2. Narration (Kokoro)
const narration = await call<{ durationSec: number }>('narrate', { id });
await approve(id, 'narration');

// 3. Storyboard: cut at the first two sentence ends.
const words = JSON.parse((await call<{ content: string }>('project_file', { id, file: 'audio/words.json' })).content).words as {
  text: string;
  start: number;
  end: number;
}[];
const end = Math.round((narration.durationSec + 0.6) * 100) / 100;
const ends = words.filter((w) => /[.!?]$/.test(w.text)).map((w) => w.end);
const c1 = Math.round((ends[0] + 0.15) * 100) / 100;
const c2 = Math.round((ends[1] + 0.15) * 100) / 100;
const say = (from: number, to: number) => words.filter((w) => w.start >= from - 0.01 && w.end <= to + 0.2).map((w) => w.text).join(' ');
const shots = [
  { id: 's1', from: 0, to: c1, onScreen: 'Four coloured blocks drop and tumble onto a tiled floor; each hit is heard', camera: { type: 'dolly', note: 'slow push in' } },
  { id: 's2', from: c1, to: c2, onScreen: 'Maya sprints along a curve towards the blocks and slows to a stop', camera: { type: 'follow', note: 'tracking from the side' } },
  { id: 's3', from: c2, to: end, onScreen: 'Maya beside the blocks, focus pulls from the blocks to her; she waves; callout "no foot sliding"', camera: { type: 'dolly', note: 'gentle push, focus pull' } },
].map((s) => ({ ...s, narration: say(s.from, s.to), assets: ['floor', 'blocks', 'Maya', 'sky'] }));
await call('save_storyboard', { id, storyboard: { version: 1, shots } });
await approve(id, 'storyboard');

// 4. Assets: all free. Floor and blocks baked procedurally, Maya built by the character builder, the sky reused.
const sky = (await call<{ hits: { id: string; kind: string }[] }>('asset_search', { query: 'sky', kind: 'hdri' })).hits.find((r) => r.kind === 'hdri');
if (!sky) throw new Error('No HDRI in the library: run npm run e2e once (it downloads a free Poly Haven sky).');
await call('save_asset_plan', {
  id,
  items: [
    { name: 'floor', action: 'procedural', note: 'tiled floor, 30 m' },
    { name: 'blocks', action: 'procedural', note: 'four 30 cm blocks in the style palette' },
    { name: 'Maya', action: 'character', note: 'runner, 1.7 m, orange top' },
    { name: 'sky', action: 'reuse', assetId: sky.id },
  ],
});
await call('approve_asset_plan', { id });
const FLOOR = `
const c = document.createElement('canvas'); c.width = c.height = 512;
const g = c.getContext('2d');
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#b9ae9f' : '#a99d8c'; g.fillRect(x * 64, y * 64, 64, 64); }
const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(15, 15);
const m = new THREE.Mesh(new THREE.BoxGeometry(30, 0.02, 30), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
m.position.y = -0.01;
return m;`;
const floor = await call<{ ref: string }>('asset_create_procedural', { id, name: 'Tiled floor', tags: ['floor', 'ground', 'tiles'], code: FLOOR, params: {}, seed: 1 });
const colors = ['#e4572e', '#f3a712', '#29335c', '#1fa39a'];
const blocks: string[] = [];
for (const [i, c] of colors.entries()) {
  const code = `return new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshStandardMaterial({ color: params.color, roughness: 0.5 }));`;
  blocks.push((await call<{ ref: string }>('asset_create_procedural', { id, name: `Block ${i + 1}`, tags: ['block', 'cube', 'toy'], code, params: { color: c }, seed: 1 })).ref);
}
const maya = await call<{ ref: string; character: { clips: Record<string, { durationSec: number; strideM?: number }> } }>('asset_create_character', {
  id,
  name: 'Maya',
  tags: ['person', 'runner', 'woman'],
  heightM: 1.7,
  seed: 21,
  build: 'slim',
  palette: { shirt: '#e4572e', pants: '#29335c', shoes: '#f2f2f2' },
});
await call('use_asset', { id, assetId: sky.id });
await call('asset_contact_sheet', { id });
await approve(id, 'assets');

// 5. Scene
const runFrom = c1 + 0.1;
const runTo = c2 - 0.25;
const stop: [number, number, number] = [-0.95, 0, 0.75];
const drops: [number, number, number][] = [
  [0, 0.9, 0],
  [0.06, 1.5, 0.04],
  [-0.08, 2.1, -0.03],
  [0.2, 2.8, 0.06],
];
const objects: Record<string, unknown>[] = [{ id: 'floor', asset: floor.ref, transform: { position: [0, 0, 0] } }];
const bodies: Record<string, unknown>[] = [];
drops.forEach((p, i) => {
  objects.push({ id: `b${i}`, asset: blocks[i], transform: { position: p, rotation: [i * 17, i * 31, i * 11] } });
  bodies.push({ object: `b${i}`, type: 'dynamic', restitution: 0.25, friction: 0.7, start: 0.3 + i * 0.35, angularVelocity: [i * 0.7, 0.5, -i * 0.4] });
});
objects.push({
  id: 'maya',
  asset: maya.ref,
  transform: { position: [0, 0, 0] },
  motion: [{ type: 'path', points: [[-10, 0, -1.5], [-5.5, 0, -1.8], [-2.2, 0, -0.4], stop], from: runFrom, to: runTo, ease: 'inOut', orient: true }],
  animation: {
    clip: 'Idle',
    then: [
      { clip: 'Run', at: runFrom - 0.15, matchSpeed: true },
      { clip: 'Idle', at: runTo + 0.05 },
      { clip: 'Wave', at: Math.min(runTo + 1.4, end - 2) },
    ],
  },
});
const scene = {
  version: 1,
  format: { width: 1080, height: 1920, fps: 30, duration: end },
  environment: { hdri: `lib:${sky.id}`, exposure: 1, rotation: 200 },
  objects,
  camera: [
    { shot: 's1', from: 0, to: c1, type: 'dolly', fromPos: [0.2, 1.2, 3.6], toPos: [0.1, 0.95, 2.7], lookAt: [0, 0.4, 0], fov: 35 },
    { shot: 's2', from: c1, to: c2, type: 'follow', target: 'maya', offset: [0.7, 1.6, 6.2], fov: 35 },
    { shot: 's3', from: c2, to: end, type: 'dolly', fromPos: [-0.1, 1.35, 7.4], toPos: [-0.25, 1.3, 6.4], lookAt: [-0.45, 0.95, 0.4], fov: 35 },
  ],
  post: {
    shutter: 180,
    dof: {
      focus: [
        { at: 0, target: 'b0' },
        { at: c2 + 0.3, target: 'b0' },
        { at: c2 + 1.1, target: [stop[0], 1.3, stop[2]], pull: 0.8 },
      ],
      aperture: 0.004,
    },
  },
  overlays: [
    { type: 'label', text: 'every hit is heard', anchor: { object: 'b0' }, start: Math.min(2.2, c1 - 1.4), end: c1 - 0.2, size: 1.1 },
    { type: 'label', text: 'no foot sliding', anchor: { object: 'maya', offset: [0, 1.85, 0] }, shift: [0.12, -0.08], start: c2 + 0.9, end: end - 0.4, size: 1.1 },
  ],
  physics: { bodies },
  captions: { style: 'bold-center', source: 'audio/words.json', placement: 'lower' },
  audio: {
    narration: 'audio/narration.wav',
    ambience: { sound: 'ambience-room', gain: -26 },
    sfx: [
      { sound: 'whoosh-fast', atShot: 's2', offset: -0.15, gain: -6 },
      { sound: 'pop', at: c2 + 0.9, gain: -8 },
    ],
    impacts: { sound: 'impact-wood', minSpeed: 0.4 },
  },
};
const saved = await call<{ ok: boolean; errors?: unknown[] }>('save_scene', { id, scene });
if (!saved.ok) throw new Error('scene did not validate');
const mid = (a: number, b: number) => Math.round(((a + b) / 2) * 10) / 10;
const previews = await call<{ files: string[] }>('preview_frames', { id, times: [1.2, c1 - 0.5, mid(c1, c2), c2 - 0.4, c2 + 1.5, end - 0.6] });
// This run checks the pipeline, not the look. An override needs one failed round first, so score one honest "no",
// then let the gate through the way the person would, in words.
const seen = (evidence: string) => ({ yes: true, evidence });
const gateAnswers = {
  attached: seen('every object rests on the ground or is held'),
  framing: { yes: false, evidence: 'pipeline test frames, not composed for a viewer', fix: 'compose the shots for a real video' },
  story: seen('the frame shows what the narration names'),
  // Asked only when the video aims to look real.
  real: seen('pipeline test: realism is not what this run checks'),
  reference: seen('pipeline test: no reference stills to compare'),
  materials: seen('pipeline test: materials are not what this run checks'),
};
await call('review_frames', { id, frames: previews.files.map((file) => ({ file, answers: gateAnswers })) });
await call('gate_override', { id, what: 'scene', userWords: 'e2e test' });
await approve(id, 'scene');

// 6. Draft, then the final render
const draft = await call<{ file: string }>('render_video', { id, draft: true });
const out = await call<{ file: string; durationSec: number }>('render_video', { id });
await approve(id, 'render');
console.log(`\nproject: ${id}\ndraft: ${draft.file}\nmp4: ${out.file} (${out.durationSec} s)`);
await client.close();
