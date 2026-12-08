/**
 * End-to-end smoke test on a real machine: node scripts/smoke.ts [--narrate]
 * Uses SHORTSMITH_HOME (default ~/shortsmith). Installs the fixture assets into its library if missing,
 * creates a project, approves the earlier steps directly (smoke only — real approvals come from the user),
 * copies examples/duck-pond, then validate → approve scene → preview [0, 4] → render.
 * --narrate: saves a 40-word script, narrates it with the configured TTS (SHORTSMITH_TTS=fake is free), and
 * renders the scene with that narration and its word captions.
 */
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { libraryDir, projectDir, workspaceRoot } from '../src/config.ts';
import { runNarrate } from '../src/narration/narrate.ts';
import { draftFromFiles } from '../src/project/inputs.ts';
import { approveStep, createProject, markDraft } from '../src/project/state.ts';
import { previewFrames } from '../src/render/preview.ts';
import { renderVideo } from '../src/render/video.ts';
import { validateScene } from '../src/scene/validate.ts';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const example = path.join(repo, 'examples', 'duck-pond');
const narrate = process.argv.includes('--narrate');

console.log(`workspace: ${workspaceRoot()}`);
for (const id of ['box-01', 'sphere-01', 'sky-kloofendal-01']) {
  const dest = path.join(libraryDir(), id);
  if (!(await stat(dest).catch(() => null))) {
    await cp(path.join(repo, 'test', 'fixtures', 'library', id), dest, { recursive: true });
    console.log(`library: installed ${id}`);
  }
}

const { id } = await createProject(narrate ? 'smoke narrated' : 'smoke duck pond');
const dir = projectDir(id);
if (narrate) {
  const script =
    'Two shapes share one sky. The box turns slowly while the chrome sphere floats and catches the light. ' +
    'Nothing here was filmed: every frame is rendered in three dimensions, then narrated and captioned automatically.';
  await writeFile(path.join(dir, 'script.md'), script + '\n');
  await draftFromFiles(id, 'script');
  await approveStep(id, 'script');
  const n = await runNarrate(new McpServer({ name: 'smoke', version: '0' }), id);
  console.log(`narration: ${n.file} (${n.durationSec} s, ${n.words} words, ${n.provider}, cost ${n.usd} USD)`);
  await approveStep(id, 'narration');
  for (const step of ['storyboard', 'assets'] as const) {
    await markDraft(id, step, 'smoke');
    await approveStep(id, step);
  }
  const scene = JSON.parse(await readFile(path.join(example, 'scene.json'), 'utf8'));
  const duration = Math.ceil(n.durationSec * 10) / 10 + 0.5;
  scene.format.duration = duration;
  scene.camera[0].to = duration / 2;
  scene.camera[1].from = duration / 2;
  scene.camera[1].to = duration;
  scene.audio = { narration: 'audio/narration.wav' };
  await writeFile(path.join(dir, 'scene.json'), JSON.stringify(scene, null, 2));
} else {
  for (const step of ['script', 'narration', 'storyboard', 'assets'] as const) {
    await markDraft(id, step, 'smoke');
    await approveStep(id, step);
  }
  await cp(path.join(example, 'scene.json'), path.join(dir, 'scene.json'));
  await mkdir(path.join(dir, 'audio'), { recursive: true });
  await cp(path.join(example, 'words.json'), path.join(dir, 'audio', 'words.json'));
}

const v = await validateScene(id);
if (!v.ok) {
  console.error('validation failed:', v.errors);
  process.exit(1);
}
await draftFromFiles(id, 'scene');
await approveStep(id, 'scene');

let t0 = performance.now();
const prev = await previewFrames(id, [0, 4]);
console.log(`previews (${((performance.now() - t0) / 1000).toFixed(1)} s): ${prev.files.join(', ')}`);

t0 = performance.now();
let lastPct = -1;
const res = await renderVideo(id, (done, total) => {
  const pct = Math.floor((done / total) * 10) * 10;
  if (pct !== lastPct) {
    lastPct = pct;
    process.stdout.write(`${pct}% `);
  }
});
const secs = (performance.now() - t0) / 1000;
console.log('');
console.log(`webglRenderer: ${res.webglRenderer}`);
console.log(`warning: ${res.warning ?? 'none'}`);
console.log(`mp4: ${res.file}`);
console.log(`render time: ${secs.toFixed(1)} s for ${res.durationSec} s of video (${((res.durationSec * 30) / secs).toFixed(1)} frames/s)`);
