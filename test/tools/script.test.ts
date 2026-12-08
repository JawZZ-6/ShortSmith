import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../../src/config.ts';
import { approveStep, loadProject, markDraft } from '../../src/project/state.ts';
import { hashFiles, stepInputs } from '../../src/project/inputs.ts';
import { setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  ws = await setupWorkspace('script');
  mcp = await connect({ approval: 'client' });
});
afterEach(async () => {
  await mcp.close();
  await ws.cleanup();
});

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

async function newProject(): Promise<string> {
  return (await mcp.call('project_create', { name: 'script test' })).json().id;
}

/** Writes fake narration files and approves narration with the real file hash. */
async function fakeNarration(id: string) {
  const dir = projectDir(id);
  await mkdir(path.join(dir, 'audio'), { recursive: true });
  await writeFile(path.join(dir, 'audio', 'narration.wav'), 'wav');
  await writeFile(path.join(dir, 'audio', 'words.json'), JSON.stringify({ words: [] }));
  const files = stepInputs('narration');
  await markDraft(id, 'narration', await hashFiles(id, files), files);
  await approveStep(id, 'narration');
}

describe('save_script', () => {
  it('writes script.md, marks script draft and estimates 150 wpm', async () => {
    const id = await newProject();
    const res = await mcp.call('save_script', { id, text: words(150) });
    expect(res.isError).toBe(false);
    const out = res.json();
    expect(out).toMatchObject({ words: 150, estimatedSec: 60 });
    expect(await readFile(path.join(projectDir(id), 'script.md'), 'utf8')).toBe(words(150) + '\n');
    const st = await loadProject(id);
    expect(st.steps.script.status).toBe('draft');
    expect(st.steps.script.inputHash).toBe(await hashFiles(id, ['script.md']));
  });

  it('saving again after approval makes script draft and an approved narration stale', async () => {
    const id = await newProject();
    await mcp.call('save_script', { id, text: 'one two three' });
    expect((await mcp.call('approve_step', { id, step: 'script' })).isError).toBe(false);
    await fakeNarration(id);
    await mcp.call('save_script', { id, text: 'one two four' });
    const st = await loadProject(id);
    expect(st.steps.script.status).toBe('draft');
    expect(st.steps.narration.status).toBe('stale');
  });

  it('saving the same text again keeps later steps approved', async () => {
    const id = await newProject();
    await mcp.call('save_script', { id, text: 'one two three' });
    await mcp.call('approve_step', { id, step: 'script' });
    await fakeNarration(id);
    await mcp.call('save_script', { id, text: 'one two three' });
    expect((await loadProject(id)).steps.narration.status).toBe('approved');
  });

  it('changing words.json after narration approval: approve_step(storyboard) and later tools refuse', async () => {
    const id = await newProject();
    await mcp.call('save_script', { id, text: 'one two three' });
    await mcp.call('approve_step', { id, step: 'script' });
    await fakeNarration(id);
    await markDraft(id, 'storyboard', 'sb');
    await writeFile(path.join(projectDir(id), 'audio', 'words.json'), JSON.stringify({ words: [{ text: 'x', start: 0, end: 1 }] }));
    const res = await mcp.call('approve_step', { id, step: 'storyboard' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('narration changed');
    await approveStep(id, 'storyboard');
    await markDraft(id, 'assets', 'a');
    await approveStep(id, 'assets');
    const v = await mcp.call('validate_scene', { id });
    expect(v.isError).toBe(true);
    expect(v.text).toContain('narration changed');
  });

  it('approve_step refuses a draft whose files changed after it was drafted', async () => {
    const id = await newProject();
    await mcp.call('save_script', { id, text: 'one two three' });
    await writeFile(path.join(projectDir(id), 'script.md'), 'edited by hand\n');
    const res = await mcp.call('approve_step', { id, step: 'script' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/changed/);
    expect((await loadProject(id)).steps.script.status).toBe('draft');
  });

  it('refuses empty text', async () => {
    const id = await newProject();
    expect((await mcp.call('save_script', { id, text: '   ' })).isError).toBe(true);
  });
});

describe('hashFiles', () => {
  it('hashes missing files as empty and depends on order and content', async () => {
    const id = await newProject();
    const a = await hashFiles(id, ['script.md']);
    await writeFile(path.join(projectDir(id), 'script.md'), 'x');
    const b = await hashFiles(id, ['script.md']);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).not.toBe(a);
    expect(await hashFiles(id, ['script.md', 'scene.json'])).not.toBe(await hashFiles(id, ['scene.json', 'script.md']));
  });
});
