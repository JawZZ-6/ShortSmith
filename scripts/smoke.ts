/**
 * End-to-end smoke test on a real machine: node scripts/smoke.ts
 * Uses SHORTSMITH_HOME (default ~/shortsmith). Installs the fixture assets into its library if missing,
 * creates a project, approves steps 1-4 directly (smoke only — real approvals come from the user),
 * copies examples/duck-pond, then validate → approve scene → preview [0, 4] → render.
 */
import { cp, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { libraryDir, projectDir, workspaceRoot } from '../src/config.ts';
import { approveStep, createProject, markDraft } from '../src/project/state.ts';
import { previewFrames } from '../src/render/preview.ts';
import { renderVideo } from '../src/render/video.ts';
import { scenePath, validateScene } from '../src/scene/validate.ts';
import { hashFile } from '../src/tools/util.ts';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const example = path.join(repo, 'examples', 'duck-pond');

console.log(`workspace: ${workspaceRoot()}`);
for (const id of ['box-01', 'sphere-01', 'sky-kloofendal-01']) {
  const dest = path.join(libraryDir(), id);
  if (!(await stat(dest).catch(() => null))) {
    await cp(path.join(repo, 'test', 'fixtures', 'library', id), dest, { recursive: true });
    console.log(`library: installed ${id}`);
  }
}

const { id } = await createProject('smoke duck pond');
for (const step of ['script', 'narration', 'storyboard', 'assets'] as const) {
  await markDraft(id, step, 'smoke');
  await approveStep(id, step);
}
const dir = projectDir(id);
await cp(path.join(example, 'scene.json'), path.join(dir, 'scene.json'));
await mkdir(path.join(dir, 'audio'), { recursive: true });
await cp(path.join(example, 'words.json'), path.join(dir, 'audio', 'words.json'));

const v = await validateScene(id);
if (!v.ok) {
  console.error('validation failed:', v.errors);
  process.exit(1);
}
await markDraft(id, 'scene', await hashFile(scenePath(id)));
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
