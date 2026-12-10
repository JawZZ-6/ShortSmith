import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../../src/config.ts';
import { checkStoryboard } from '../../src/storyboard/schema.ts';
import { approveStep, loadProject, markDraft } from '../../src/project/state.ts';
import { basicScene, setupWorkspace, withWorld } from '../helpers/workspace.ts';
import { writeSine } from '../helpers/media.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  ws = await setupWorkspace('storyboard');
  mcp = await connect({ approval: 'client' });
});
afterEach(async () => {
  await mcp.close();
  await ws.cleanup();
});

const shot = (id: string, from: number, to: number) => ({
  id,
  from,
  to,
  narration: 'words',
  onScreen: 'a duck on a pond',
  camera: { type: 'orbit' as const, note: 'slow orbit' },
  assets: ['duck', 'pond'],
});

describe('checkStoryboard', () => {
  const sb = (...shots: ReturnType<typeof shot>[]) => ({ version: 1 as const, shots });
  it('accepts contiguous shots covering the narration', () => {
    expect(checkStoryboard(sb(shot('s1', 0, 4), shot('s2', 4, 9.5)), 9.6, 9.3)).toEqual({ errors: [], warnings: [] });
  });
  it('reports gaps, overlaps, a late start and duplicate ids', () => {
    const r = checkStoryboard(sb(shot('s1', 0.5, 4), shot('s2', 4.5, 8), shot('s2', 7, 9.5)), 9.6, 9.3);
    const msgs = r.errors.map((e) => e.message).join('\n');
    expect(msgs).toMatch(/first shot "s1" must start at 0s/);
    expect(msgs).toMatch(/gap between shots "s1" and "s2" \(4s → 4.5s\)/);
    expect(msgs).toMatch(/overlap/);
    expect(msgs).toMatch(/duplicate shot id "s2"/);
  });
  it('the last shot must reach the last word and not run past the narration', () => {
    expect(checkStoryboard(sb(shot('s1', 0, 8)), 9.6, 9.3).errors[0].message).toMatch(/ends at 8s, before the last word ends \(9.3s\)/);
    expect(checkStoryboard(sb(shot('s1', 0, 12)), 9.6, 9.3).errors[0].message).toMatch(/runs past the narration/);
  });
  it('warns about shots shorter than 2 s or longer than 6 s', () => {
    const r = checkStoryboard(sb(shot('s1', 0, 1.5), shot('s2', 1.5, 9.4)), 9.6, 9.3);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(2);
  });
});

async function narratedProject(): Promise<string> {
  const { id } = (await mcp.call('project_create', { name: 'sb' })).json();
  const dir = projectDir(id);
  await mkdir(path.join(dir, 'audio'), { recursive: true });
  writeSine(path.join(dir, 'audio', 'narration.wav'), 9.6);
  await writeFile(path.join(dir, 'audio', 'words.json'), JSON.stringify({ words: [{ text: 'hi', start: 0.2, end: 9.3 }] }));
  for (const s of ['script', 'narration']) {
    await markDraft(id, s as never, 'h');
    await approveStep(id, s as never);
  }
  return id;
}

describe('save_storyboard', () => {
  it('ok → writes storyboard.json and drafts the step', async () => {
    const id = await narratedProject();
    const res = await mcp.call('save_storyboard', { id, storyboard: { version: 1, shots: [shot('s1', 0, 4), shot('s2', 4, 9.5)] } });
    expect(res.isError, res.text).toBe(false);
    expect(res.json()).toMatchObject({ ok: true, errors: [], warnings: [] });
    expect(JSON.parse(await readFile(path.join(projectDir(id), 'storyboard.json'), 'utf8')).shots).toHaveLength(2);
    expect((await loadProject(id)).steps.storyboard.status).toBe('draft');
  });

  it('errors → nothing written, step unchanged', async () => {
    const id = await narratedProject();
    const res = await mcp.call('save_storyboard', { id, storyboard: { version: 1, shots: [shot('s1', 0, 4), shot('s2', 5, 9.5)] } });
    expect(res.json()).toMatchObject({ ok: false });
    expect((await loadProject(id)).steps.storyboard.status).toBe('pending');
  });

  it('needs narration approved', async () => {
    const { id } = (await mcp.call('project_create', { name: 'early' })).json();
    const res = await mcp.call('save_storyboard', { id, storyboard: { version: 1, shots: [shot('s1', 0, 4)] } });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('narration');
  });
});

describe('save_scene', () => {
  it('writes scene.json, validates and drafts when ok; reports errors otherwise', async () => {
    const { id } = (await mcp.call('project_create', { name: 'scene' })).json();
    for (const s of ['script', 'narration', 'storyboard', 'assets']) {
      await markDraft(id, s as never, 'h');
      await approveStep(id, s as never);
    }
    const ok = await mcp.call('save_scene', { id, scene: withWorld(basicScene()) });
    expect(ok.isError, ok.text).toBe(false);
    expect(ok.json()).toEqual({ ok: true, errors: [] });
    expect((await loadProject(id)).steps.scene.status).toBe('draft');
    const bad = basicScene();
    bad.objects[0].asset = 'lib:missing-01';
    const res = (await mcp.call('save_scene', { id, scene: bad })).json();
    expect(res.ok).toBe(false);
    expect(res.errors[0].message).toContain('missing-01');
  });
});

describe('project_list and project_file', () => {
  it('lists projects newest first with the next step to do', async () => {
    const a = (await mcp.call('project_create', { name: 'first' })).json().id;
    await new Promise((r) => setTimeout(r, 15));
    const b = (await mcp.call('project_create', { name: 'second' })).json().id;
    await markDraft(b, 'script', 'h');
    await approveStep(b, 'script');
    const { projects } = (await mcp.call('project_list', {})).json();
    expect(projects.map((p: { id: string }) => p.id)).toEqual([b, a]);
    expect(projects[0].next).toBe('narration');
    expect(projects[1].next).toBe('script');
  });

  it('reads allowed project files and refuses others', async () => {
    const { id } = (await mcp.call('project_create', { name: 'files' })).json();
    await mcp.call('save_script', { id, text: 'hello there' });
    const res = (await mcp.call('project_file', { id, file: 'script.md' })).json();
    expect(res.content).toBe('hello there\n');
    expect((await mcp.call('project_file', { id, file: '../x' })).isError).toBe(true);
    expect((await mcp.call('project_file', { id, file: 'out/final.mp4' })).isError).toBe(true);
    expect((await mcp.call('project_file', { id, file: 'storyboard.json' })).text).toMatch(/does not exist yet/);
  });
});
