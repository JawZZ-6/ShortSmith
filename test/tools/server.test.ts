import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { approveStep, loadProject, markDraft } from '../../src/project/state.ts';
import { projectDir } from '../../src/config.ts';
import { basicScene, setupWorkspace, withWorld } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';
import { passGate } from '../helpers/gate.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  ws = await setupWorkspace('mcp');
  mcp = await connect();
});
afterEach(async () => {
  await mcp.close();
  await ws.cleanup();
});

async function projectWithScene(name: string, through: string[] = ['script', 'narration', 'storyboard', 'assets']) {
  const { id, dir } = (await mcp.call('project_create', { name })).json();
  for (const step of through) {
    await markDraft(id, step as never, `h-${step}`);
    await approveStep(id, step as never);
  }
  await writeFile(path.join(dir, 'scene.json'), JSON.stringify(withWorld(basicScene()), null, 2));
  return id as string;
}

describe('MCP server', () => {
  it('lists exactly the registered tools', async () => {
    const { tools } = await mcp.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['approve_asset_plan', 'approve_step', 'asset_contact_sheet', 'asset_create_procedural', 'asset_fetch_polyhaven', 'asset_fetch_polypizza', 'asset_create_blender', 'asset_generate_3d', 'asset_search', 'asset_thumbnail', 'save_asset_plan', 'use_asset', 'preview_frames', 'project_create', 'project_file', 'project_list', 'project_status', 'narrate', 'render_video', 'save_scene', 'save_script', 'save_storyboard', 'validate_scene', 'style_list', 'style_get', 'style_save', 'project_set_style', 'sfx_search', 'sfx_import', 'asset_import', 'asset_create_character', 'asset_retarget', 'asset_remove', 'kit_list', 'asset_build_kit', 'mechanism_events', 'review_frames', 'gate_status', 'gate_override', 'world_status', 'world_install'].sort(),
    );
    for (const t of tools) expect(t.description).toBeTruthy();
  });

  it('labels every tool so Codex can run it without its own "allow this tool?" prompt', async () => {
    const { tools } = await mcp.client.listTools();
    // An unlabelled tool counts as destructive under the MCP spec, and Codex asks before every such call.
    for (const t of tools) {
      expect(typeof t.annotations?.readOnlyHint, t.name).toBe('boolean');
      expect(typeof t.annotations?.destructiveHint, t.name).toBe('boolean');
      expect(typeof t.annotations?.openWorldHint, t.name).toBe('boolean');
    }
    expect(tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name)).toEqual(['asset_remove']);
    expect(tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name).sort()).toEqual(
      ['asset_search', 'gate_status', 'kit_list', 'mechanism_events', 'project_file', 'project_list', 'project_status', 'style_get', 'style_list', 'world_status'],
    );
  });

  it('project_create returns the id and folder; project_status returns the state', async () => {
    const created = (await mcp.call('project_create', { name: 'Duck Pond!' })).json();
    expect(created).toEqual({ id: 'duck-pond', dir: projectDir('duck-pond') });
    const status = (await mcp.call('project_status', { id: 'duck-pond' })).json();
    expect(status.steps.script.status).toBe('pending');
    expect(status.language).toBe('en');
  });

  it('render_video on a new project is refused: scene is not approved', async () => {
    await mcp.call('project_create', { name: 'fresh' });
    const res = await mcp.call('render_video', { id: 'fresh' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('scene');
    expect(res.text).toContain('approved');
  });

  it('validate_scene on the fixture → ok, and marks scene as draft', async () => {
    const id = await projectWithScene('valid');
    const res = await mcp.call('validate_scene', { id });
    expect(res.isError).toBe(false);
    expect(res.json()).toEqual({ ok: true, errors: [] });
    const state = await loadProject(id);
    expect(state.steps.scene.status).toBe('draft');
    expect(state.steps.scene.inputHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('validate_scene reports errors without marking the step', async () => {
    const id = await projectWithScene('invalid');
    const scene = basicScene();
    scene.objects[0].asset = 'lib:nope';
    await writeFile(path.join(projectDir(id), 'scene.json'), JSON.stringify(scene));
    const res = (await mcp.call('validate_scene', { id })).json();
    expect(res.ok).toBe(false);
    expect((await loadProject(id)).steps.scene.status).toBe('pending');
  });

  it('validate_scene, preview_frames and draft renders need assets approved', async () => {
    const id = await projectWithScene('early', ['script']);
    for (const tool of ['validate_scene', 'preview_frames', 'render_video']) {
      const res = await mcp.call(tool, { id, times: [0], draft: true });
      expect(res.isError).toBe(true);
      expect(res.text).toContain('assets');
    }
  });

  it('render_video refuses when scene.json changed after approval', async () => {
    const id = await projectWithScene('changed');
    await mcp.call('validate_scene', { id });
    await approveStep(id, 'scene');
    // The final is locked until the gate passes; this test is about rendering, not the gate.
    await passGate(id);
    const scene = basicScene();
    scene.camera[0].fov = 50;
    await writeFile(path.join(projectDir(id), 'scene.json'), JSON.stringify(scene));
    const res = await mcp.call('render_video', { id });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/changed since it was approved/);
  });

  it('unknown project ids and unsafe ids come back as tool errors', async () => {
    expect((await mcp.call('project_status', { id: 'missing' })).isError).toBe(true);
    const bad = await mcp.call('project_status', { id: '../../etc' });
    expect(bad.isError).toBe(true);
  });
});

describe('MCP server: rendering tools (@gpu)', () => {
  it('preview_frames writes PNGs; render_video writes the MP4, approves the render step and sends progress', async () => {
    const { id, dir } = (await mcp.call('project_create', { name: 'full' })).json();
    for (const step of ['script', 'narration', 'storyboard', 'assets'] as const) {
      await markDraft(id, step, `h-${step}`);
      await approveStep(id, step);
    }
    await writeFile(path.join(dir, 'scene.json'), JSON.stringify(basicScene()));
    const prev = (await mcp.call('preview_frames', { id, times: [0, 1] })).json();
    // The gated frames (the middle of each shot) always come along with the asked times.
    expect(prev.gated).toEqual([0.5, 1.5]);
    expect(prev.files.map((f: string) => path.basename(f))).toEqual(['t0.png', 't0.5.png', 't1.png', 't1.5.png']);
    expect(typeof prev.quality.pass).toBe('boolean');
    expect(prev.webglRenderer).toMatch(/\S/);

    // A draft render needs only the assets approved, and does not touch the render step.
    const draft = (await mcp.call('render_video', { id, draft: true })).json();
    expect(draft.file).toBe(path.join(dir, 'out', 'draft.mp4'));
    expect((await loadProject(id)).steps.render.status).toBe('pending');

    await mcp.call('validate_scene', { id });
    await approveStep(id, 'scene');
    // The final is locked until the gate passes; this test is about rendering, not the gate.
    await passGate(id);
    const progress: number[] = [];
    const res = await mcp.client.callTool(
      { name: 'render_video', arguments: { id, resolution: '1080p', fps: 30 } },
      undefined,
      { onprogress: (p) => progress.push(p.progress), timeout: 300_000 },
    );
    expect(res.isError).toBeFalsy();
    const out = JSON.parse((res.content as { text: string }[])[0].text);
    expect(out.file).toBe(path.join(dir, 'out', 'final.mp4'));
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.at(-1)).toBe(60);
    // The final's resolution form was the user's approval: the render step approves itself.
    expect((await loadProject(id)).steps.render.status).toBe('approved');
  }, 300_000);
});
