import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { projectDir } from '../../src/config.ts';
import { addUsed, readProjectAssets } from '../../src/assets/project-assets.ts';
import { approveStep, loadProject, markDraft } from '../../src/project/state.ts';
import { pngSize } from '../helpers/png.ts';
import { setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>>;
let prompts: string[];
let reply: ElicitResult;
beforeEach(async () => {
  ws = await setupWorkspace('plan');
  delete process.env.MESHY_USD_PER_CREDIT;
  mcp = await connect({}, { elicitation: { form: {} } });
  prompts = [];
  reply = { action: 'accept', content: { approve: true } };
  mcp.client.setRequestHandler(ElicitRequestSchema, async (req) => {
    prompts.push(req.params.message);
    return reply;
  });
});
afterEach(async () => {
  await mcp.close();
  await ws.cleanup();
});

async function project(): Promise<string> {
  const { id } = (await mcp.call('project_create', { name: 'plan' })).json();
  for (const s of ['script', 'narration', 'storyboard']) {
    await markDraft(id, s as never, `h-${s}`);
    await approveStep(id, s as never);
  }
  return id;
}

const ITEMS = [
  { name: 'sky', action: 'reuse', assetId: 'sky-kloofendal-01' },
  { name: 'duck', action: 'polyhaven', polyhavenId: 'rubber_duck_toy' },
  { name: 'lighthouse', action: 'generate', prompt: 'a red and white lighthouse', quality: 'standard' },
  { name: 'crate', action: 'procedural' },
];

describe('asset plan', () => {
  it('save_asset_plan prices generate items and sums the total; approval asks the user with a summary', async () => {
    const id = await project();
    const res = await mcp.call('save_asset_plan', { id, items: ITEMS });
    expect(res.isError, res.text).toBe(false);
    const plan = (await readProjectAssets(id)).plan!;
    expect(plan.items.map((i) => i.estUsd)).toEqual([0, 0, 0.6, 0]);
    expect(plan.totalUsd).toBe(0.6);
    expect((await loadProject(id)).assetPlan?.status).toBe('draft');
    const ok = await mcp.call('approve_asset_plan', { id });
    expect(ok.isError, ok.text).toBe(false);
    expect(prompts[0]).toMatch(new RegExp(`^Approve the asset plan for ${id}\\? 1 reused, 1 downloaded \\(free\\), 1 generated \\(about \\$0\\.60\\), 1 procedural`));
    expect(prompts[0]).toContain('sky: reuse sky-kloofendal-01');
    expect(prompts[0]).toContain('duck: Poly Haven rubber_duck_toy (free)');
    expect(prompts[0]).toContain('lighthouse: generate "a red and white lighthouse" (standard, about $0.60)');
    expect(prompts[0]).toContain('crate: procedural (free)');
    expect((await loadProject(id)).assetPlan?.status).toBe('approved');
  });

  it('a free plan is approved without a form (the user said yes in chat); SHORTSMITH_CHECKPOINT_FORMS=all brings the form back', async () => {
    const id = await project();
    await mcp.call('save_asset_plan', { id, items: ITEMS.filter((i) => i.action !== 'generate') });
    const ok = await mcp.call('approve_asset_plan', { id });
    expect(ok.json()).toEqual({ approved: true });
    expect(prompts).toEqual([]);
    expect((await loadProject(id)).assetPlan?.status).toBe('approved');

    const id2 = await project();
    await mcp.call('save_asset_plan', { id: id2, items: ITEMS.filter((i) => i.action !== 'generate') });
    process.env.SHORTSMITH_CHECKPOINT_FORMS = 'all';
    try {
      await mcp.call('approve_asset_plan', { id: id2 });
    } finally {
      delete process.env.SHORTSMITH_CHECKPOINT_FORMS;
    }
    expect(prompts).toHaveLength(1);
  });

  it('parallel additions to the used list are all kept', async () => {
    const id = await project();
    await Promise.all(['a-01', 'b-01', 'c-01', 'd-01'].map((assetId) => addUsed(id, { assetId, origin: 'downloaded', usd: 0 })));
    expect((await readProjectAssets(id)).used.map((u) => u.assetId).sort()).toEqual(['a-01', 'b-01', 'c-01', 'd-01']);
  });

  it('a declined approval leaves the plan draft', async () => {
    const id = await project();
    await mcp.call('save_asset_plan', { id, items: ITEMS });
    reply = { action: 'decline' };
    const res = await mcp.call('approve_asset_plan', { id });
    expect(res.text).toContain('Not approved by user');
    expect((await loadProject(id)).assetPlan?.status).toBe('draft');
  });

  it('changing the plan after approval resets it to draft; the same plan stays approved', async () => {
    const id = await project();
    await mcp.call('save_asset_plan', { id, items: ITEMS });
    await mcp.call('approve_asset_plan', { id });
    await mcp.call('save_asset_plan', { id, items: ITEMS });
    expect((await loadProject(id)).assetPlan?.status).toBe('approved');
    await mcp.call('save_asset_plan', { id, items: ITEMS.slice(0, 2) });
    expect((await loadProject(id)).assetPlan?.status).toBe('draft');
  });

  it('a generate item needs a prompt; a reuse item needs an existing asset', async () => {
    const id = await project();
    expect((await mcp.call('save_asset_plan', { id, items: [{ name: 'x', action: 'generate' }] })).text).toMatch(/prompt/);
    expect((await mcp.call('save_asset_plan', { id, items: [{ name: 'x', action: 'reuse', assetId: 'nope-01' }] })).text).toMatch(/nope-01/);
  });

  it('needs the storyboard approved', async () => {
    const { id } = (await mcp.call('project_create', { name: 'early' })).json();
    const res = await mcp.call('save_asset_plan', { id, items: ITEMS });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('storyboard');
  });
});

describe('contact sheet checkpoint', () => {
  it('refuses before the plan is approved', async () => {
    const id = await project();
    await mcp.call('save_asset_plan', { id, items: ITEMS.slice(0, 1) });
    await mcp.call('use_asset', { id, assetId: 'sky-kloofendal-01' });
    const res = await mcp.call('asset_contact_sheet', { id });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/not approved/);
  });

  it('after approval: writes the sheet, makes the assets step a draft that approve_step accepts', async () => {
    const id = await project();
    await mcp.call('save_asset_plan', { id, items: [ITEMS[0], { name: 'box', action: 'reuse', assetId: 'box-01' }] });
    await mcp.call('approve_asset_plan', { id });
    expect((await mcp.call('use_asset', { id, assetId: 'sky-kloofendal-01' })).isError).toBe(false);
    await mcp.call('use_asset', { id, assetId: 'box-01' });
    const res = await mcp.call('asset_contact_sheet', { id });
    expect(res.isError, res.text).toBe(false);
    const out = res.json();
    expect(out.file).toBe(path.join(projectDir(id), 'assets', 'contact-sheet.png'));
    expect(pngSize(await readFile(out.file)).width).toBe(1080);
    expect(out.assets.map((a: { ref: string }) => a.ref)).toEqual(['lib:sky-kloofendal-01', 'lib:box-01']);
    expect((await loadProject(id)).steps.assets.status).toBe('draft');
    const ok = await mcp.call('approve_step', { id, step: 'assets' });
    expect(ok.isError, ok.text).toBe(false);
    expect((await loadProject(id)).steps.assets.status).toBe('approved');
  });

  it('use_asset of an unknown asset fails', async () => {
    const id = await project();
    const res = await mcp.call('use_asset', { id, assetId: 'ghost-01' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('ghost-01');
    await expect(stat(path.join(projectDir(id), 'assets.json'))).rejects.toThrow();
  });
});
