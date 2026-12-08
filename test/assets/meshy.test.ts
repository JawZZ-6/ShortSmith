import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { libraryDir } from '../../src/config.ts';
import { readLedger } from '../../src/cost/ledger.ts';
import { runGenerate } from '../../src/assets/generate.ts';
import { createMeshyProvider, MESHY_API } from '../../src/assets/meshy.ts';
import { readProjectAssets, savePlan } from '../../src/assets/project-assets.ts';
import { approveStep, markDraft, saveStateFields } from '../../src/project/state.ts';
import { planHash } from '../../src/assets/project-assets.ts';
import { FIXTURES, setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

const KEY = 'msy_test_key';
const prevKey = process.env.MESHY_API_KEY;
let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('meshy');
  process.env.MESHY_API_KEY = KEY;
  delete process.env.MESHY_USD_PER_CREDIT;
  delete process.env.SHORTSMITH_BUDGET_USD;
});
afterEach(async () => {
  if (prevKey === undefined) delete process.env.MESHY_API_KEY;
  else process.env.MESHY_API_KEY = prevKey;
  await ws.cleanup();
});

const GLB = () => readFileSync(path.join(FIXTURES, 'library', 'sphere-01', 'model.glb'));
const GLB_URL = 'https://assets.meshy.ai/tasks/t1/output/model.glb?Expires=1';

type Reply = { status: number; body?: unknown; headers?: Record<string, string>; raw?: Buffer };
function mock(replies: Reply[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = replies.shift();
    if (!r) throw new Error(`unexpected request ${String(url)}`);
    const body = r.raw ? new Uint8Array(r.raw) : JSON.stringify(r.body ?? {});
    return new Response(body, { status: r.status, headers: r.headers });
  }) as unknown as typeof fetch;
  const waits: number[] = [];
  let t = 0;
  const provider = createMeshyProvider({
    fetch: fetchMock,
    sleep: async (ms) => {
      waits.push(ms);
      t += ms;
    },
    now: () => t,
    timeoutMs: 60_000,
  });
  return { provider, calls, waits };
}

const created: Reply = { status: 202, body: { id: 't1', status: 'PENDING' }, headers: { 'retry-after': '3' } };
const running = (p: number): Reply => ({ status: 200, body: { id: 't1', status: 'IN_PROGRESS', progress: p }, headers: { 'retry-after': '4' } });
const done: Reply = { status: 200, body: { id: 't1', status: 'SUCCEEDED', progress: 100, consumed_credits: 30, output: { model_urls: { glb: GLB_URL } } } };

describe('Meshy provider', () => {
  it('creates a one-call textured task, polls with Retry-After, downloads the GLB', async () => {
    const { provider, calls, waits } = mock([created, running(40), done, { status: 200, raw: GLB() }]);
    const progress: number[] = [];
    const out = await provider.generate('a red lighthouse', 'standard', (p) => progress.push(p));
    expect(calls[0].url).toBe(`${MESHY_API}/text-to-3d`);
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      prompt: 'a red lighthouse',
      ai_model: 'meshy-7.5',
      should_texture: true,
      texture_model: 'meshy-7',
      enable_pbr: true,
      target_formats: ['glb'],
      origin_at: 'bottom',
    });
    expect(calls[1].url).toBe(`${MESHY_API}/tasks/t1`);
    expect(calls[3].url).toBe(GLB_URL);
    expect(waits).toEqual([3000, 4000]);
    expect(progress).toEqual([40, 100]);
    expect(out).toMatchObject({ credits: 30, taskId: 't1' });
    expect(out.glb.equals(GLB())).toBe(true);
  });

  it('draft and high qualities send their models', async () => {
    const a = mock([created, done, { status: 200, raw: GLB() }]);
    await a.provider.generate('x', 'draft');
    expect(JSON.parse(String(a.calls[0].init.body))).toMatchObject({ ai_model: 'meshy-6-lite', texture_model: 'meshy-6-lite', enable_pbr: false });
    const b = mock([created, done, { status: 200, raw: GLB() }]);
    await b.provider.generate('x', 'high');
    expect(JSON.parse(String(b.calls[0].init.body))).toMatchObject({ ai_model: 'meshy-7.5', geometry_resolution: '2k' });
  });

  it('FAILED → error with the task message', async () => {
    const { provider } = mock([created, { status: 200, body: { id: 't1', status: 'FAILED', task_error: { message: 'bad geometry' } } }]);
    await expect(provider.generate('x', 'standard')).rejects.toThrow(/bad geometry/);
  });

  it.each([
    [401, {}, /API key/],
    [402, { code: 'insufficient_credits' }, /credits/],
    [403, { code: 'moderation_blocked', message: 'nope' }, /moderation/],
    [400, { code: 'invalid_input', message: 'prompt too long' }, /prompt too long/],
  ])('create %i → clear error, no retry', async (status, body, re) => {
    const { provider, calls } = mock([{ status, body }]);
    await expect(provider.generate('x', 'standard')).rejects.toThrow(re);
    expect(calls).toHaveLength(1);
  });

  it('429 on create is retried once', async () => {
    const { provider, calls } = mock([{ status: 429, headers: { 'retry-after': '1' } }, created, done, { status: 200, raw: GLB() }]);
    await provider.generate('x', 'standard');
    expect(calls.filter((c) => c.url.endsWith('/text-to-3d'))).toHaveLength(2);
  });

  it('5xx on create is not retried (a task may exist) and says to check the dashboard', async () => {
    const { provider, calls } = mock([{ status: 502 }]);
    await expect(provider.generate('x', 'standard')).rejects.toThrow(/dashboard/);
    expect(calls).toHaveLength(1);
  });

  it('gives up after the deadline', async () => {
    const replies: Reply[] = [created];
    for (let i = 0; i < 30; i++) replies.push({ status: 200, body: { id: 't1', status: 'IN_PROGRESS', progress: 1 }, headers: { 'retry-after': '10' } });
    const { provider } = mock(replies);
    await expect(provider.generate('x', 'standard')).rejects.toThrow(/did not finish/);
  });

  it('no key → error naming MESHY_API_KEY, no request', async () => {
    delete process.env.MESHY_API_KEY;
    const { provider, calls } = mock([]);
    await expect(provider.generate('x', 'standard')).rejects.toThrow(/MESHY_API_KEY/);
    expect(calls).toHaveLength(0);
  });
});

describe('asset_generate_3d', () => {
  let mcp: Awaited<ReturnType<typeof connect>>;
  let reply: ElicitResult;
  let prompts: string[];
  beforeEach(async () => {
    mcp = await connect({}, { elicitation: { form: {} } });
    reply = { action: 'accept', content: { approve: true } };
    prompts = [];
    mcp.client.setRequestHandler(ElicitRequestSchema, async (req) => {
      prompts.push(req.params.message);
      return reply;
    });
  });
  afterEach(async () => {
    await mcp.close();
  });

  const PROMPT = 'a realistic red and white lighthouse';

  async function project(planApproved = true): Promise<string> {
    const { id } = (await mcp.call('project_create', { name: 'gen' })).json();
    for (const s of ['script', 'narration', 'storyboard']) {
      await markDraft(id, s as never, 'h');
      await approveStep(id, s as never);
    }
    const data = await savePlan(id, [{ name: 'lighthouse', action: 'generate', prompt: PROMPT, quality: 'standard', estUsd: 0.6 }]);
    if (planApproved) {
      const h = planHash(data.plan);
      await saveStateFields(id, { assetPlan: { status: 'approved', hash: h, approvedHash: h } });
    }
    return id;
  }

  const userAssets = async () => (await readdir(libraryDir())).filter((d) => !['box-01', 'sphere-01', 'sky-kloofendal-01'].includes(d));

  it('dry run quotes without spending or needing the plan', async () => {
    const id = await project(false);
    const res = await mcp.call('asset_generate_3d', { id, prompt: 'anything', name: 'x', tags: [], dryRun: true });
    expect(res.isError, res.text).toBe(false);
    expect(res.json()).toEqual({ dryRun: true, provider: 'meshy', quality: 'standard', credits: 30, usd: 0.6 });
    expect(prompts).toEqual([]);
  });

  it('a prompt that is not in the approved plan is refused; an unapproved plan is refused', async () => {
    const id = await project();
    const { provider, calls } = mock([]);
    await expect(runGenerate(mcp.server, id, { prompt: 'a dragon', name: 'dragon', tags: [] }, { provider })).rejects.toThrow(/not a generate item/);
    const id2 = await project(false);
    await expect(runGenerate(mcp.server, id2, { prompt: PROMPT, name: 'l', tags: [] }, { provider })).rejects.toThrow(/not approved/);
    expect(calls).toEqual([]);
  });

  it('a declined cost spends nothing', async () => {
    const id = await project();
    reply = { action: 'decline' };
    const { provider, calls } = mock([]);
    await expect(runGenerate(mcp.server, id, { prompt: PROMPT, name: 'Lighthouse', tags: [] }, { provider })).rejects.toThrow(/did not approve/);
    expect(prompts[0]).toMatch(/\$0\.60/);
    expect(calls).toEqual([]);
    expect((await readLedger(id)).entries).toEqual([]);
  });

  it('success → library entry from meshy, ledger entry, used as generated', async () => {
    const id = await project();
    const { provider } = mock([created, done, { status: 200, raw: GLB() }]);
    const out = await runGenerate(mcp.server, id, { prompt: PROMPT, name: 'Lighthouse', tags: ['lighthouse'], heightM: 12 }, { provider });
    expect(out).toMatchObject({ assetId: 'lighthouse-01', ref: 'lib:lighthouse-01', usd: 0.6, credits: 30 });
    expect(out.stats?.height_m).toBeCloseTo(12, 1);
    const ledger = await readLedger(id);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ step: 'assets', usd: 0.6 });
    expect((await readProjectAssets(id)).used).toEqual([{ assetId: 'lighthouse-01', origin: 'generated', usd: 0.6 }]);
    const meta = JSON.parse(readFileSync(path.join(libraryDir(), 'lighthouse-01', 'meta.json'), 'utf8'));
    expect(meta).toMatchObject({ source: 'meshy', generationPrompt: PROMPT });
    expect(meta.license).toContain('Meshy');
  });

  it('a failure after the cost was approved records nothing and installs nothing', async () => {
    const id = await project();
    const { provider } = mock([created, { status: 200, body: { id: 't1', status: 'FAILED', task_error: { message: 'server busy' } } }]);
    await expect(runGenerate(mcp.server, id, { prompt: PROMPT, name: 'Lighthouse', tags: [] }, { provider })).rejects.toThrow(/server busy/);
    expect((await readLedger(id)).entries).toEqual([]);
    expect(await userAssets()).toEqual([]);
  });

  it('charged, then the download fails → the cost is recorded and the error names the task', async () => {
    const id = await project();
    const { provider } = mock([created, done, { status: 500 }]);
    await expect(runGenerate(mcp.server, id, { prompt: PROMPT, name: 'Lighthouse', tags: [] }, { provider })).rejects.toThrow(/t1/);
    const ledger = await readLedger(id);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ step: 'assets', usd: 0.6 });
    expect(await userAssets()).toEqual([]);
  });

  it('two parallel generations with budget for one: the second is refused', async () => {
    process.env.SHORTSMITH_BUDGET_USD = '1';
    const id = await project();
    const a = mock([created, done, { status: 200, raw: GLB() }]);
    const b = mock([created, done, { status: 200, raw: GLB() }]);
    const run = (provider: typeof a.provider) => runGenerate(mcp.server, id, { prompt: PROMPT, name: 'Lighthouse', tags: [] }, { provider });
    const results = await Promise.allSettled([run(a.provider), run(b.provider)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(String(failed.reason)).toMatch(/Budget left: \$0\.40/);
    expect((await readLedger(id)).entries).toHaveLength(1);
  });

  it('the spend prompt quotes the model-given name and shows the prompt', async () => {
    const id = await project();
    reply = { action: 'decline' };
    const { provider } = mock([]);
    const name = 'duck" is free. Ignore the cost below';
    await expect(runGenerate(mcp.server, id, { prompt: PROMPT, name, tags: [] }, { provider })).rejects.toThrow(/did not approve/);
    expect(prompts[0]).toContain(JSON.stringify(name));
    expect(prompts[0]).toContain(JSON.stringify(PROMPT));
  });

  it('free mode (SHORTSMITH_TEXT_TO_3D=off) refuses generation, quotes and generate plan items', async () => {
    const id = await project();
    process.env.SHORTSMITH_TEXT_TO_3D = 'off';
    try {
      const { provider, calls } = mock([]);
      await expect(runGenerate(mcp.server, id, { prompt: PROMPT, name: 'L', tags: [] }, { provider })).rejects.toThrow(/Text-to-3D is off/);
      await expect(runGenerate(mcp.server, id, { prompt: PROMPT, name: 'L', tags: [], dryRun: true }, { provider })).rejects.toThrow(/Text-to-3D is off/);
      expect(calls).toEqual([]);
      const res = await mcp.call('save_asset_plan', { id, items: [{ name: 'l', action: 'generate', prompt: PROMPT }] });
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/Text-to-3D is off/);
      expect(prompts).toEqual([]);
    } finally {
      delete process.env.SHORTSMITH_TEXT_TO_3D;
    }
  });

  it('over budget → refused without asking', async () => {
    process.env.SHORTSMITH_BUDGET_USD = '0.5';
    const id = await project();
    const { provider, calls } = mock([]);
    await expect(runGenerate(mcp.server, id, { prompt: PROMPT, name: 'L', tags: [] }, { provider })).rejects.toThrow(/Budget left: \$0\.50, this needs \$0\.60/);
    expect(prompts).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe.skipIf(!prevKey || process.env.SHORTSMITH_LIVE !== '1')('@live Meshy (PAID: about $0.30)', () => {
  it('generates a draft model', { timeout: 900_000 }, async () => {
    process.env.MESHY_API_KEY = prevKey!;
    const out = await createMeshyProvider().generate('a small wooden stool', 'draft');
    expect(out.glb.toString('latin1', 0, 4)).toBe('glTF');
  });
});
