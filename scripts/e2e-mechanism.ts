/**
 * Machine explainer end-to-end run through the real MCP server: node scripts/e2e-mechanism.ts
 *
 * Stands in for the user (answers every approval "yes") and makes the four-stroke example: placeholder voice, the
 * workshop style, the engine from the part kit (built on this computer), the example scene (examples/four-stroke) with
 * its cutaway, ghost, highlights, labels on moving parts and sounds on engine events, preview frames and a draft render.
 * Nothing paid and nothing downloaded. Prints the preview and MP4 paths at the end.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
env.SHORTSMITH_TTS = 'fake';
env.SHORTSMITH_TEXT_TO_3D = 'fake';
env.SHORTSMITH_BUDGET_USD = '0';
delete env.ELEVENLABS_API_KEY;
delete env.MESHY_API_KEY;

const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(repo, 'bin', 'shortsmith-mcp.js')], env, stderr: 'inherit' });
const client = new Client({ name: 'shortsmith-e2e-mechanism', version: '0' }, { capabilities: { elicitation: { form: {} } } });
client.setRequestHandler(ElicitRequestSchema, async (req) => {
  console.log(`  [user prompt] ${req.params.message} → yes`);
  return { action: 'accept', content: { approve: true } };
});
await client.connect(transport);

const LONG = { timeout: 30 * 60_000, resetTimeoutOnProgress: true };
async function call<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
  const t0 = performance.now();
  const res = await client.callTool({ name, arguments: args }, undefined, LONG);
  const text = (res.content as { type: string; text?: string }[]).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  if (res.isError) throw new Error(`${name} failed (${secs} s): ${text}`);
  console.log(`${name} (${secs} s): ${text.length > 400 ? text.slice(0, 400) + '…' : text}`);
  return JSON.parse(text) as T;
}
const approve = (id: string, step: string) => call('approve_step', { id, step });

const scene = JSON.parse(await readFile(path.join(repo, 'examples', 'four-stroke', 'scene.json'), 'utf8'));

// 1. Style and script
const { id } = await call<{ id: string }>('project_create', { name: 'e2e four-stroke' });
await call('project_set_style', { id, style: 'workshop' });
const script =
  "This is a four stroke single, the engine in most small motorbikes. Let's cut it open. " +
  'Intake: the piston drops and the intake valve lets in air and fuel. Compression: both valves close and the piston squeezes the mix. ' +
  'Power: the spark plug fires and the blast drives the piston down. Exhaust: the exhaust valve opens and the piston pushes burnt gas out. ' +
  'The camshaft turns at half crank speed. Now, real speed.';
await call('save_script', { id, text: script });
await approve(id, 'script');

// 2. Narration (placeholder voice: 0.4 s a word)
const narration = await call<{ durationSec: number }>('narrate', { id });
if (narration.durationSec > scene.format.duration) throw new Error(`narration ${narration.durationSec}s is longer than the example's ${scene.format.duration}s`);
await approve(id, 'narration');

// 3. Storyboard: the example's shots.
const words = JSON.parse((await call<{ content: string }>('project_file', { id, file: 'audio/words.json' })).content).words as { text: string; start: number; end: number }[];
const say = (from: number, to: number) => words.filter((w) => w.start >= from - 0.01 && w.start < to).map((w) => w.text).join(' ');
const onScreen: Record<string, string> = {
  s1: 'The whole engine on the graphite sweep, filling the frame, slow push in',
  s2: 'Camera holds; the cutaway sweeps in, cut faces red',
  s3: 'Slow cycle at 15 rpm (1/100 speed): the four strokes named on screen, labels on the intake valve, piston and spark plug; the spark plug flashes',
  s4: 'Head and cover ghosted, the camshaft glows: it turns at half crank speed',
  s5: 'Engine speeds up to its real 1,500 rpm; slow orbit',
};
const shots = scene.camera.map((c: { shot: string; from: number; to: number; type: string }) => ({
  id: c.shot,
  from: c.from,
  to: c.to,
  narration: say(c.from, c.to),
  onScreen: onScreen[c.shot],
  camera: { type: c.type, note: c.shot === 's2' ? 'hold while the cutaway sweeps in' : 'slow, eased' },
  assets: ['engine', 'workshop sweep'],
}));
await call('save_storyboard', { id, storyboard: { version: 1, shots } });
await approve(id, 'storyboard');

// 4. Assets: the engine from the part kit.
await call('kit_list', {});
await call('save_asset_plan', { id, items: [{ name: 'engine', action: 'kit', kitType: 'engine-4t-single', note: 'default 149 cc single' }] });
await call('approve_asset_plan', { id });
await call('asset_build_kit', { id, type: 'engine-4t-single' });
await call('mechanism_events', { type: 'engine-4t-single', rpm: scene.mechanisms[0].crank.rpm, duration: 19.4 });
await call('asset_contact_sheet', { id });
await approve(id, 'assets');

// 5. Scene
const saved = await call<{ ok: boolean; errors?: unknown[]; warnings?: unknown[] }>('save_scene', { id, scene });
if (!saved.ok) throw new Error('scene did not validate');
const valid = await call<{ ok: boolean; warnings?: unknown[] }>('validate_scene', { id });
if (!valid.ok) throw new Error('validate_scene failed');
const previews = await call<{ files: string[]; quality: { pass: boolean; real: boolean; failing: { file: string; checks: { name: string; message?: string }[] }[] } }>(
  'preview_frames',
  { id, times: [4.6, 9.0, 15, 25] },
);
console.log(`quality gate (measured): ${previews.quality.pass ? 'pass' : 'fail'}, real video: ${previews.quality.real}`);
for (const f of previews.quality.failing) console.log(`  ${path.basename(f.file)}: ${f.checks.map((c) => c.message ?? c.name).join(' | ')}`);

// The scorecard, answered honestly for the untextured draft engine: the craft holds, the realism does not (yet).
const yes = (evidence: string) => ({ yes: true, evidence });
const no = (evidence: string, fix: string) => ({ yes: false, evidence, fix });
const answers = {
  real: no('flat grey and cream untextured castings read as a 3D model', 'real materials for the kit (part B)'),
  reference: no('no reference still ships for the workshop look yet', 'compare once part B ships references'),
  attached: yes('the engine rests on the graphite sweep, every part in place'),
  framing: yes('the engine fills the frame above the captions'),
  materials: no('no casting grain, machining marks or wear on the engine', 'textured kit materials (part B)'),
  story: yes('the frame shows the parts the narration names at this moment'),
};
const review = await call<{ pass: boolean; roundsLeft: number }>('review_frames', { id, frames: previews.files.map((file) => ({ file, answers })) });
if (review.pass) throw new Error('expected the untextured draft engine to fail the realism half of the gate');
// Stands in for the person saying "use it anyway" in chat: the override records their words.
await call('gate_override', { id, what: 'scene', userWords: 'e2e test' });
await call('gate_status', { id });
await approve(id, 'scene');

// 6. Draft
const draft = await call<{ file: string }>('render_video', { id, draft: true });
console.log(`\nproject: ${id}\npreviews: ${previews.files.join(', ')}\ndraft: ${draft.file}`);
await client.close();
