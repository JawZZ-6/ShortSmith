import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../../src/config.ts';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { approveStep, loadProject, markDraft } from '../../src/project/state.ts';
import { createProject } from '../../src/project/state.ts';
import type { ServerOptions } from '../../src/server.ts';
import { setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>> | undefined;
beforeEach(async () => {
  ws = await setupWorkspace('approve');
});
afterEach(async () => {
  await mcp?.close();
  mcp = undefined;
  await ws.cleanup();
});

const mcp_approveDirect = (id: string, step: 'script' | 'narration') => approveStep(id, step);

async function draftScript(): Promise<string> {
  const { id } = await createProject('approve me');
  await markDraft(id, 'script', 'h1');
  return id;
}

/** Connects a client that answers every elicitation with `reply`, recording the prompts it saw. */
async function withElicitation(reply: ElicitResult, opts: ServerOptions = {}, capability: Record<string, unknown> = { form: {} }) {
  const prompts: string[] = [];
  mcp = await connect(opts, { elicitation: capability });
  mcp.client.setRequestHandler(ElicitRequestSchema, async (req) => {
    prompts.push(req.params.message);
    return reply;
  });
  return prompts;
}

describe('approve_step', () => {
  it('asks the user via elicitation; accept + approve:true approves', async () => {
    const id = await draftScript();
    await writeFile(path.join(projectDir(id), 'script.md'), 'A rubber duck can cross an ocean.\n');
    const prompts = await withElicitation({ action: 'accept', content: { approve: true } });
    const res = await mcp!.call('approve_step', { id, step: 'script' });
    expect(res.isError).toBe(false);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatch(new RegExp(`^Approve script for ${id}\\?`));
    // The form shows what is being approved: the script text from disk, not the model's description of it.
    expect(prompts[0]).toContain(await readFile(path.join(projectDir(id), 'script.md'), 'utf8').then((t) => t.trim()));
    expect((await loadProject(id)).steps.script.status).toBe('approved');
  });

  it('treats a legacy empty elicitation capability as form support', async () => {
    const id = await draftScript();
    await withElicitation({ action: 'accept', content: { approve: true } }, {}, {});
    await mcp!.call('approve_step', { id, step: 'script' });
    expect((await loadProject(id)).steps.script.status).toBe('approved');
  });

  it('accept + approve:false leaves the step draft', async () => {
    const id = await draftScript();
    await withElicitation({ action: 'accept', content: { approve: false } });
    const res = await mcp!.call('approve_step', { id, step: 'script' });
    expect(res.text).toContain('Not approved by user');
    expect((await loadProject(id)).steps.script.status).toBe('draft');
  });

  it('decline leaves the step draft', async () => {
    const id = await draftScript();
    await withElicitation({ action: 'decline' });
    const res = await mcp!.call('approve_step', { id, step: 'script' });
    expect(res.text).toContain('Not approved by user');
    expect((await loadProject(id)).steps.script.status).toBe('draft');
  });

  it('cancel leaves the step draft', async () => {
    const id = await draftScript();
    await withElicitation({ action: 'cancel' });
    await mcp!.call('approve_step', { id, step: 'script' });
    expect((await loadProject(id)).steps.script.status).toBe('draft');
  });

  it('without elicitation and without the flag: error that names --approval=client', async () => {
    const id = await draftScript();
    mcp = await connect();
    const res = await mcp.call('approve_step', { id, step: 'script' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('--approval=client');
    expect((await loadProject(id)).steps.script.status).toBe('draft');
  });

  it('with --approval=client the call itself is the approval', async () => {
    const id = await draftScript();
    mcp = await connect({ approval: 'client' });
    const res = await mcp.call('approve_step', { id, step: 'script' });
    expect(res.isError).toBe(false);
    expect((await loadProject(id)).steps.script.status).toBe('approved');
  });

  it('with --approval=client it does not also elicit (the client already asked the user)', async () => {
    const id = await draftScript();
    const prompts = await withElicitation({ action: 'decline' }, { approval: 'client' });
    await mcp!.call('approve_step', { id, step: 'script' });
    expect(prompts).toEqual([]);
    expect((await loadProject(id)).steps.script.status).toBe('approved');
  });

  it('refuses a stale step (it must be redone first) without prompting', async () => {
    const { id } = await createProject('stale one');
    await markDraft(id, 'script', 'a');
    await mcp_approveDirect(id, 'script');
    await markDraft(id, 'narration', 'n');
    await mcp_approveDirect(id, 'narration');
    await markDraft(id, 'script', 'b');
    await mcp_approveDirect(id, 'script'); // narration is now stale
    const prompts = await withElicitation({ action: 'accept', content: { approve: true } });
    const res = await mcp!.call('approve_step', { id, step: 'narration' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/stale/);
    expect(prompts).toEqual([]);
  });

  it('does not approve a draft that changed while the user was being asked', async () => {
    const id = await draftScript();
    mcp = await connect({}, { elicitation: { form: {} } });
    mcp.client.setRequestHandler(ElicitRequestSchema, async () => {
      await markDraft(id, 'script', 'changed-during-prompt');
      return { action: 'accept', content: { approve: true } };
    });
    const res = await mcp.call('approve_step', { id, step: 'script' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/changed/);
    expect((await loadProject(id)).steps.script).toMatchObject({ status: 'draft', inputHash: 'changed-during-prompt' });
  });

  it('refuses a pending step before asking the user anything', async () => {
    const { id } = await createProject('nothing yet');
    const prompts = await withElicitation({ action: 'accept', content: { approve: true } });
    const res = await mcp!.call('approve_step', { id, step: 'script' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('pending');
    expect(prompts).toEqual([]);
  });

  it('narration, assets and scene are approved without a form (the user said yes in chat)', async () => {
    const { id } = await createProject('light steps');
    await markDraft(id, 'script', 's');
    await approveStep(id, 'script');
    await markDraft(id, 'narration', 'n');
    const prompts = await withElicitation({ action: 'decline' });
    const res = await mcp!.call('approve_step', { id, step: 'narration' });
    expect(res.isError, res.text).toBe(false);
    expect(prompts).toEqual([]);
    expect((await loadProject(id)).steps.narration.status).toBe('approved');
  });

  it('storyboard still shows a form', async () => {
    const { id } = await createProject('key steps');
    for (const s of ['script', 'narration'] as const) {
      await markDraft(id, s, s);
      await approveStep(id, s);
    }
    await markDraft(id, 'storyboard', 'b');
    const prompts = await withElicitation({ action: 'decline' });
    const res = await mcp!.call('approve_step', { id, step: 'storyboard' });
    expect(res.text).toContain('Not approved by user');
    expect(prompts).toHaveLength(1);
    expect((await loadProject(id)).steps.storyboard.status).toBe('draft');
  });

  it('SHORTSMITH_CHECKPOINT_FORMS=all shows a form at every step again', async () => {
    const { id } = await createProject('all forms');
    await markDraft(id, 'script', 's');
    await approveStep(id, 'script');
    await markDraft(id, 'narration', 'n');
    const prompts = await withElicitation({ action: 'decline' });
    process.env.SHORTSMITH_CHECKPOINT_FORMS = 'all';
    try {
      const res = await mcp!.call('approve_step', { id, step: 'narration' });
      expect(res.text).toContain('Not approved by user');
    } finally {
      delete process.env.SHORTSMITH_CHECKPOINT_FORMS;
    }
    expect(prompts).toHaveLength(1);
    expect((await loadProject(id)).steps.narration.status).toBe('draft');
  });

  it('approving a render the final form already approved is a friendly no-op', async () => {
    const { id } = await createProject('rendered');
    for (const s of ['script', 'narration', 'storyboard', 'assets', 'scene', 'render'] as const) {
      await markDraft(id, s, s);
      await approveStep(id, s);
    }
    const prompts = await withElicitation({ action: 'decline' });
    const res = await mcp!.call('approve_step', { id, step: 'render' });
    expect(res.isError).toBe(false);
    expect(res.json()).toMatchObject({ approved: true });
    expect(prompts).toEqual([]);
  });
});
