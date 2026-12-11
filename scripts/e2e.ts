/**
 * End-to-end run through the real MCP server, the way Codex drives it: node scripts/e2e.ts
 *
 * Starts bin/shortsmith-mcp.js over stdio with SHORTSMITH_TTS=fake and SHORTSMITH_TEXT_TO_3D=fake (nothing paid), then
 * calls the tools in pipeline order. This script stands in for the user: it answers every approval form "yes" and logs
 * what the user would have been asked. Downloads a real CC0 model and HDRI from Poly Haven (free) and bakes a procedural
 * pond. Uses SHORTSMITH_HOME (default ~/shortsmith). Prints the MP4 path at the end.
 *
 * `--tts kokoro` narrates with the free local Kokoro voice instead of placeholder tones (first run downloads ~370 MB).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
const ttsArg = process.argv.indexOf('--tts');
env.SHORTSMITH_TTS = ttsArg > 0 && process.argv[ttsArg + 1] === 'kokoro' ? 'kokoro' : 'fake';
env.SHORTSMITH_TEXT_TO_3D = 'fake';
env.SHORTSMITH_BUDGET_USD = '0';
delete env.ELEVENLABS_API_KEY;
delete env.MESHY_API_KEY;

const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(repo, 'bin', 'shortsmith-mcp.js')], env, stderr: 'inherit' });
const client = new Client({ name: 'shortsmith-e2e', version: '0' }, { capabilities: { elicitation: { form: {} } } });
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
const approve = (id: string, step: string) => call(`approve_step`, { id, step });

// 1. Script
const { id } = await call<{ id: string }>('project_create', { name: 'e2e rubber duck' });
const script =
  'A rubber duck can cross an ocean. In nineteen ninety-two, a storm knocked thousands of bath toys off a cargo ship. ' +
  'They drifted for years, mapping currents nobody had measured. So the next time you see a rubber duck, remember: it might be a sailor.';
await call('save_script', { id, text: script });
await approve(id, 'script');

// 2. Narration
const narration = await call<{ durationSec: number }>('narrate', { id });
await approve(id, 'narration');

// 3. Storyboard: three shots cut at sentence ends.
const words = JSON.parse((await call<{ content: string }>('project_file', { id, file: 'audio/words.json' })).content).words as {
  text: string;
  start: number;
  end: number;
}[];
const end = Math.round((narration.durationSec + 0.4) * 100) / 100;
const sentenceEnds = words.filter((w) => /[.!?]$/.test(w.text)).map((w) => w.end);
const cutAt = (target: number) => sentenceEnds.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
const c1 = cutAt(end / 3);
const c2 = cutAt((2 * end) / 3) > c1 ? cutAt((2 * end) / 3) : (c1 + end) / 2;
const say = (from: number, to: number) => words.filter((w) => w.start >= from - 0.01 && w.end <= to + 0.01).map((w) => w.text).join(' ');
const shots = [
  { id: 's1', from: 0, to: c1, onScreen: 'Close-up of a yellow rubber duck floating on a small pond', camera: { type: 'dolly', note: 'push in' } },
  { id: 's2', from: c1, to: c2, onScreen: 'The duck bobbing on the water, seen from all sides', camera: { type: 'orbit', note: 'slow orbit' } },
  { id: 's3', from: c2, to: end, onScreen: 'Rising up to reveal the pond and the sky', camera: { type: 'crane', note: 'rise to aerial' } },
].map((s) => ({ ...s, narration: say(s.from, s.to), assets: ['rubber duck', 'pond', 'sky'] }));
await call('save_storyboard', { id, storyboard: { version: 1, shots } });
await approve(id, 'storyboard');

// 4. Assets: plan → approve → fetch / bake → contact sheet → approve.
const HDRI = 'kloofendal_48d_partly_cloudy_puresky';
await call('asset_search', { query: 'rubber duck' });
await call('save_asset_plan', {
  id,
  items: [
    { name: 'rubber duck', action: 'polyhaven', polyhavenId: 'rubber_duck_toy' },
    { name: 'sky', action: 'polyhaven', polyhavenId: HDRI },
    { name: 'pond', action: 'procedural', note: 'water disc with grass and a ring of stones' },
  ],
});
await call('approve_asset_plan', { id });
const duck = await call<{ ref: string; stats: { height_m: number; width_m: number } }>('asset_fetch_polyhaven', { id, polyhavenId: 'rubber_duck_toy' });
const sky = await call<{ ref: string }>('asset_fetch_polyhaven', { id, polyhavenId: HDRI });
const h = duck.stats.height_m;
const R = Math.max(h * 8, 0.6);
const pondCode = `
const R = params.radius;
const g = new THREE.Group();
const grass = new THREE.Mesh(new THREE.RingGeometry(R * 0.98, R * 3, 96), new THREE.MeshStandardMaterial({ color: '#4f6b32', roughness: 0.95 }));
grass.rotation.x = -Math.PI / 2;
g.add(grass);
const water = new THREE.Mesh(new THREE.CircleGeometry(R, 96), new THREE.MeshPhysicalMaterial({ color: '#1f4a56', roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05 }));
water.rotation.x = -Math.PI / 2;
water.position.y = 0.002;
g.add(water);
const stoneMat = new THREE.MeshStandardMaterial({ color: '#8b8478', roughness: 0.85 });
const n = 70;
for (let i = 0; i < n; i++) {
  const r = R * (0.05 + rng() * 0.05);
  const s = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), stoneMat);
  s.scale.set(1 + rng() * 0.5, 0.5 + rng() * 0.4, 1 + rng() * 0.3);
  const a = (i / n) * Math.PI * 2 + rng() * 0.05;
  const d = R * (0.98 + rng() * 0.08);
  s.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
  s.rotation.y = rng() * Math.PI;
  g.add(s);
}
return g;`;
const pond = await call<{ ref: string }>('asset_create_procedural', {
  id,
  name: 'Small pond',
  tags: ['pond', 'water', 'stones', 'grass', 'ground'],
  code: pondCode,
  params: { radius: R },
  seed: 7,
});
await call('asset_contact_sheet', { id });
await approve(id, 'assets');

// 5. Scene
const scene = {
  version: 1,
  format: { width: 1080, height: 1920, fps: 30, duration: end },
  environment: { hdri: sky.ref, exposure: 1.3, rotation: 120 },
  objects: [
    { id: 'pond', asset: pond.ref, transform: { position: [0, 0, 0] } },
    {
      id: 'duck',
      asset: duck.ref,
      transform: { position: [0, -0.12 * h, 0], rotation: [0, 35, 0] },
      motion: [
        { type: 'bob', amplitude: 0.05 * h, period: 2.4 },
        { type: 'path', points: [[0, 0, 0], [0.25 * R, 0, -0.15 * R], [0.45 * R, 0, 0.1 * R]], from: c1, to: end, ease: 'inOut' },
      ],
    },
  ],
  camera: [
    { shot: 's1', from: 0, to: c1, type: 'dolly', fromPos: [0, 1.6 * h, 9 * h], toPos: [0, 0.8 * h, 3.4 * h], lookAt: 'duck', fov: 35 },
    { shot: 's2', from: c1, to: c2, type: 'orbit', target: 'duck', distance: 4.5 * h, height: 1.2 * h, angle: 20, speed: 0.35, fov: 35 },
    { shot: 's3', from: c2, to: end, type: 'crane', target: 'duck', fromHeight: 1 * h, toHeight: 2.2 * R, distance: 1.4 * R, fov: 40 },
  ],
  post: { bloom: 0.08, toneMapping: 'ACES' },
  captions: { style: 'bold-center', source: 'audio/words.json' },
  audio: { narration: 'audio/narration.wav' },
};
const saved = await call<{ ok: boolean }>('save_scene', { id, scene });
if (!saved.ok) throw new Error('scene did not validate');
const mid = (a: number, b: number) => Math.round(((a + b) / 2) * 10) / 10;
const previews = await call<{ files: string[] }>('preview_frames', { id, times: [0.3, mid(0, c1), c1 + 0.2, mid(c1, c2), c2 + 0.2, end - 0.3] });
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

// 6. Render
const out = await call<{ file: string; durationSec: number }>('render_video', { id });
await approve(id, 'render');
console.log(`\nproject: ${id}\nmp4: ${out.file} (${out.durationSec} s)`);
await client.close();
