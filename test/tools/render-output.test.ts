import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ElicitRequestSchema, type ElicitRequest, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { approveStep, markDraft } from '../../src/project/state.ts';
import { basicScene, setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';
import { probe } from '../helpers/media.ts';
import { passGate } from '../helpers/gate.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>> | undefined;
beforeEach(async () => {
  ws = await setupWorkspace('render-output');
});
afterEach(async () => {
  await mcp?.close();
  mcp = undefined;
  await ws.cleanup();
});

/** A project whose scene is approved, so a final render may run. */
async function approvedScene(name: string, gate = true): Promise<{ id: string; dir: string }> {
  const { id, dir } = (await mcp!.call('project_create', { name })).json();
  for (const step of ['script', 'narration', 'storyboard', 'assets'] as const) {
    await markDraft(id, step, `h-${step}`);
    await approveStep(id, step);
  }
  await writeFile(path.join(dir, 'scene.json'), JSON.stringify(basicScene()));
  await mcp!.call('validate_scene', { id });
  await approveStep(id, 'scene');
  if (gate) await passGate(id);
  return { id, dir };
}

/** Connects a client with form support that answers with `reply`, recording the forms it was shown. */
async function withForms(reply: ElicitResult) {
  const forms: ElicitRequest['params'][] = [];
  mcp = await connect({}, { elicitation: { form: {} } });
  mcp.client.setRequestHandler(ElicitRequestSchema, async (req) => {
    forms.push(req.params);
    return reply;
  });
  return forms;
}

describe('render_video: the user picks resolution and frame rate for the final', () => {
  it('the final is locked until the quality gate passes; nothing is rendered', async () => {
    mcp = await connect();
    const { id, dir } = await approvedScene('no gate', false);
    const res = await mcp.call('render_video', { id, resolution: '720p', fps: 24 });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/final render is locked.*preview_frames and review_frames/);
    expect(existsSync(path.join(dir, 'out', 'final.mp4'))).toBe(false);
  });

  it('without forms, asks Codex to ask the user in chat; nothing is rendered', async () => {
    mcp = await connect();
    const { id, dir } = await approvedScene('no form');
    const res = await mcp.call('render_video', { id });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Ask the user which resolution \(720p, 1080p, 1440p, 4k\) and frame rate \(24, 30, 60 fps\)/);
    expect(existsSync(path.join(dir, 'out', 'final.mp4'))).toBe(false);
  });

  it('shows a form with the resolutions and frame rates; declining cancels the render', async () => {
    const forms = await withForms({ action: 'decline' });
    const { id, dir } = await approvedScene('declined');
    const res = await mcp!.call('render_video', { id });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/cancelled/);
    expect(forms).toHaveLength(1);
    const props = (forms[0] as { requestedSchema: { properties: Record<string, { oneOf: { const: string }[]; default: string }> } })
      .requestedSchema.properties;
    expect(props.resolution.oneOf.map((o) => o.const)).toEqual(['720p', '1080p', '1440p', '4k']);
    expect(props.resolution.default).toBe('1080p');
    expect(props.fps.oneOf.map((o) => o.const)).toEqual(['24', '30', '60']);
    expect(props.fps.default).toBe('30');
    expect(existsSync(path.join(dir, 'out', 'final.mp4'))).toBe(false);
  });

  it('a draft never shows the form', async () => {
    const forms = await withForms({ action: 'decline' });
    const { id } = await approvedScene('draft');
    // The draft fails or succeeds on rendering alone; the form is never involved.
    await mcp!.call('render_video', { id, draft: true });
    expect(forms).toHaveLength(0);
  }, 300_000);

  it('(@gpu) renders at the picked size and frame rate', async () => {
    const forms = await withForms({ action: 'accept', content: { resolution: '720p', fps: '24' } });
    const { id, dir } = await approvedScene('picked');
    const res = await mcp!.client.callTool({ name: 'render_video', arguments: { id } }, undefined, { timeout: 300_000 });
    expect(res.isError).toBeFalsy();
    const out = JSON.parse((res.content as { text: string }[])[0].text);
    expect(out).toMatchObject({ width: 720, height: 1280, fps: 24 });
    expect(forms).toHaveLength(1);
    const v = probe(path.join(dir, 'out', 'final.mp4')).streams.find((s) => s.codec_type === 'video')!;
    expect(v).toMatchObject({ width: 720, height: 1280, r_frame_rate: '24/1' });
  }, 300_000);
});
