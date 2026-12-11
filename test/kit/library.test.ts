// @gpu — builds kit assets in the bakery.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ensureKitAsset, findKitAsset } from '../../src/kit/library.ts';
import { kitHash } from '../../src/kit/registry.ts';
import { lookOf, planItemProblem } from '../../src/style/art.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import { approveStep, markDraft } from '../../src/project/state.ts';
import { readProjectAssets } from '../../src/assets/project-assets.ts';
import { setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => (ws = await setupWorkspace('kit-lib')));
afterEach(async () => ws.cleanup());

describe('kit assets in the library', () => {
  it('builds once and reuses: the same type and params give the same asset', async () => {
    expect(await findKitAsset('engine-4t-single', kitHash('engine-4t-single', {}))).toBeNull();
    const a = await ensureKitAsset('engine-4t-single', {});
    const b = await ensureKitAsset('engine-4t-single', { boreMm: 57.3 });
    expect(b.id).toBe(a.id);
    expect(a.kit).toMatchObject({ type: 'engine-4t-single', hash: kitHash('engine-4t-single', {}), quality: 'draft' });
    expect(a.name).toMatch(/149 cc/);
    expect(lookOf(a)).toBe('engineered');
  });
});

describe('the engineered look', () => {
  const photoreal = StyleSchema.parse({ name: 'real', art: { fidelity: 'photoreal' } });
  const stylized = StyleSchema.parse({ name: 'toon', art: { fidelity: 'stylized' } });
  it('fits a photoreal look and not a stylized one', () => {
    const item = { action: 'kit', kitType: 'engine-4t-single' } as never;
    expect(planItemProblem(photoreal, item)).toBeNull();
    expect(planItemProblem(stylized, item)).toMatch(/kit/);
  });
});

describe('kit tools', () => {
  let mcp: Awaited<ReturnType<typeof connect>>;
  beforeEach(async () => {
    mcp = await connect({}, { elicitation: { form: {} } });
    mcp.client.setRequestHandler(ElicitRequestSchema, async () => ({ action: 'accept', content: { approve: true } }));
  });
  afterEach(async () => mcp.close());

  async function project(): Promise<string> {
    const { id } = (await mcp.call('project_create', { name: 'kit' })).json();
    for (const s of ['script', 'narration', 'storyboard']) {
      await markDraft(id, s as never, `h-${s}`);
      await approveStep(id, s as never);
    }
    return id;
  }

  it('kit_list describes the four-stroke with its parameters and part names', async () => {
    const r = (await mcp.call('kit_list', {})).json();
    const e = r.types.find((t: { type: string }) => t.type === 'engine-4t-single');
    expect(e.params.boreMm).toMatchObject({ default: 57.3, unit: 'mm' });
    expect(e.parts.piston).toBe('Piston');
  });

  it('mechanism_events lists three sparks at 120 rpm over 3 s', async () => {
    const r = await mcp.call('mechanism_events', { type: 'engine-4t-single', rpm: [{ at: 0, rpm: 120 }], duration: 3 });
    expect(r.isError, r.text).toBe(false);
    expect(r.json().events.filter((e: { name: string }) => e.name === 'spark')).toHaveLength(3);
  });

  it('asset_build_kit needs a kit item in the approved plan, then builds and adds the engine to the video', async () => {
    const id = await project();
    let r = await mcp.call('asset_build_kit', { id, type: 'engine-4t-single' });
    expect(r.isError).toBe(true);
    expect((await mcp.call('save_asset_plan', { id, items: [{ name: 'engine', action: 'kit', kitType: 'engine-4t-single' }] })).isError).toBe(false);
    expect((await mcp.call('approve_asset_plan', { id })).isError).toBe(false);
    r = await mcp.call('asset_build_kit', { id, type: 'engine-4t-single' });
    expect(r.isError, r.text).toBe(false);
    const out = r.json();
    expect(out.labels.piston).toBe('Piston');
    // The workspace already has its materials, so nothing is downloaded.
    expect(out.materials).toEqual({ downloaded: [] });
    expect((await readProjectAssets(id)).used.map((u) => u.assetId)).toContain(out.assetId);
  });

  it('save_asset_plan refuses a kit item without a type, or with bad params', async () => {
    const id = await project();
    expect((await mcp.call('save_asset_plan', { id, items: [{ name: 'engine', action: 'kit' }] })).text).toMatch(/kitType/);
    expect((await mcp.call('save_asset_plan', { id, items: [{ name: 'engine', action: 'kit', kitType: 'engine-4t-single', kitParams: { rodMm: 50, strokeMm: 80 } }] })).isError).toBe(true);
  });
});
