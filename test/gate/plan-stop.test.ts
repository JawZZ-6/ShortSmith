import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateMeta } from '../../src/library/write.ts';
import { readProjectAssets } from '../../src/assets/project-assets.ts';
import { KIT_TYPES } from '../../src/kit/registry.ts';
import { approveStep, loadProject, markDraft } from '../../src/project/state.ts';
import { connect } from '../helpers/mcp.ts';
import { setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  ws = await setupWorkspace('plan-stop');
  mcp = await connect();
});
afterEach(async () => {
  await mcp.close();
  await ws.cleanup();
});

async function project(style?: string): Promise<string> {
  const { id } = (await mcp.call('project_create', { name: 'plan stop' })).json();
  for (const s of ['script', 'narration', 'storyboard'] as const) {
    await markDraft(id, s, `h-${s}`);
    await approveStep(id, s);
  }
  if (style) {
    const r = await mcp.call('project_set_style', { id, style });
    expect(r.isError, r.text).toBe(false);
  }
  return id;
}

const KIT = { name: 'the engine', action: 'kit', kitType: 'engine-4t-single' };
const CARB = { name: 'Motorcycle float-bowl carburetor cutaway', action: 'author', subject: 'machine' };
const save = (id: string, items: unknown[]) => mcp.call('save_asset_plan', { id, items });

describe('honest stop at the plan', () => {
  it('refuses a hand-built machine in a workshop video, and offStyle does not get it through', async () => {
    const id = await project('workshop');
    const res = await save(id, [CARB]);
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/cannot be made real yet/);
    expect(res.text).toMatch(/tell the person/i);
    for (const t of KIT_TYPES) expect(res.text).toContain(t);
    const off = await save(id, [{ ...CARB, offStyle: 'no kit part exists for a carburettor yet' }]);
    expect(off.isError).toBe(true);
    expect(off.text).toMatch(/cannot be made real yet/);
  });

  it('a machine called a prop is still a machine in a real video', async () => {
    const id = await project('clean-studio');
    const res = await save(id, [KIT, { name: 'EFI throttle body', action: 'procedural', subject: 'prop' }]);
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/throttle body/);
  });

  it('supporting props stay allowed', async () => {
    const id = await project('clean-studio');
    const res = await save(id, [KIT, { name: 'paddock stand', action: 'procedural', subject: 'prop' }]);
    expect(res.isError, res.text).toBe(false);
  });

  it('a toy engine in a storybook video is fine', async () => {
    const id = await project('storybook');
    const res = await save(id, [{ name: 'toy engine', action: 'procedural', subject: 'prop' }]);
    expect(res.isError, res.text).toBe(false);
  });

  it('a kit plan in a non-workshop look gets a style steer', async () => {
    const id = await project('clean-studio');
    const res = (await save(id, [KIT])).json();
    expect(res.warnings.join(' ')).toMatch(/workshop/);
    const ws2 = await project('workshop');
    expect((await save(ws2, [KIT])).json().warnings).toBeUndefined();
  });

  it('a hand-built machine from the library or a code-built import is stopped too', async () => {
    const id = await project('workshop');
    await updateMeta('box-01', { name: 'Motorcycle carburetor', source: 'procedural', look: 'code-built' });
    const reuse = await save(id, [KIT, { name: 'the carburetor', action: 'reuse', assetId: 'box-01', offStyle: 'reusing the earlier build of it' }]);
    expect(reuse.isError).toBe(true);
    expect(reuse.text).toMatch(/cannot be made real yet/);
    const file = path.join(ws.home, 'carb.glb');
    await writeFile(file, 'x');
    const imp = await save(id, [KIT, { name: 'carburetor', action: 'import', path: file, look: 'code-built', offStyle: 'the only carb model I have' }]);
    expect(imp.isError).toBe(true);
    expect(imp.text).toMatch(/cannot be made real yet/);
  });

  it("the person's override lets the refused plan save, and says so", async () => {
    const id = await project('workshop');
    const items = [KIT, CARB];
    expect((await save(id, items)).isError).toBe(true);
    const o = await mcp.call('gate_override', { id, what: 'plan', userWords: 'just build the carb yourself, I know it will look rough' });
    expect(o.isError, o.text).toBe(false);
    const res = await save(id, items);
    expect(res.isError, res.text).toBe(false);
    expect(res.json().override).toMatch(/just build the carb yourself/);
    expect((await readProjectAssets(id)).plan?.items.length).toBe(2);
    // A different plan is not covered.
    expect((await save(id, [CARB, KIT])).isError).toBe(true);
    expect((await loadProject(id)).gate?.overrides.length).toBe(1);
  });
});

describe('vehicle topics', () => {
  it('a battery pack in a clean look is steered to the workshop look', async () => {
    const id = await project('clean-studio');
    const res = await save(id, [{ name: 'BYD blade battery pack', action: 'procedural', subject: 'prop' }]);
    expect(res.isError, res.text).toBe(false);
    expect(res.json().warnings.join(' ')).toMatch(/workshop/);
  });

  it('a hand-built battery pack in the workshop look is stopped', async () => {
    const id = await project('workshop');
    const res = await save(id, [{ name: 'blade battery pack', action: 'procedural', subject: 'prop' }]);
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/cannot be made real yet/);
  });
});
