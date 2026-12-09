import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { projectDir } from '../../src/config.ts';
import { addUsed, readProjectAssets } from '../../src/assets/project-assets.ts';
import { glbInfoOf, modelWarnings } from '../../src/library/glb-info.ts';
import { approveStep, markDraft } from '../../src/project/state.ts';
import { FIXTURES, setupWorkspace } from '../helpers/workspace.ts';
import { livingWord, scriptWritten, sourceFacts } from '../../src/assets/living.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>>;
let prompts: string[];
let reply: ElicitResult;
beforeEach(async () => {
  ws = await setupWorkspace('guardrails');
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
  const { id } = (await mcp.call('project_create', { name: 'guard' })).json();
  for (const s of ['script', 'narration', 'storyboard']) {
    await markDraft(id, s as never, `h-${s}`);
    await approveStep(id, s as never);
  }
  return id;
}

describe('model-quality guardrails in the asset plan', () => {
  it('refuses creatures and people built from code, and asks what an authored model is', async () => {
    const id = await project();
    const monkey = await mcp.call('save_asset_plan', { id, items: [{ name: 'monkey', action: 'author', subject: 'creature' }] });
    expect(monkey.isError).toBe(true);
    expect(monkey.text).toMatch(/looks like a toy/);
    expect(monkey.text).toMatch(/asset_create_character|import/);
    const person = await mcp.call('save_asset_plan', { id, items: [{ name: 'hero', action: 'procedural', subject: 'person' }] });
    expect(person.isError).toBe(true);
    const noSubject = await mcp.call('save_asset_plan', { id, items: [{ name: 'robot', action: 'author' }] });
    expect(noSubject.text).toMatch(/needs a subject/);
  });

  it('an authored machine is allowed and the approval prompt says Codex builds it itself', async () => {
    const id = await project();
    const ok = await mcp.call('save_asset_plan', { id, items: [{ name: 'robot', action: 'author', subject: 'machine' }] });
    expect(ok.isError, ok.text).toBe(false);
    // A free plan has no form by default; SHORTSMITH_CHECKPOINT_FORMS=all shows what the form says.
    process.env.SHORTSMITH_CHECKPOINT_FORMS = 'all';
    try {
      await mcp.call('approve_asset_plan', { id });
    } finally {
      delete process.env.SHORTSMITH_CHECKPOINT_FORMS;
    }
    expect(prompts[0]).toContain('1 built by Codex');
    expect(prompts[0]).toContain('robot: Codex builds this machine itself from code');
  });

  it('refuses to plan an import of a file that is not on disk', async () => {
    const id = await project();
    const missing = path.join(ws.home, 'nowhere', 'capuchin.glb');
    const res = await mcp.call('save_asset_plan', { id, items: [{ name: 'monkey', action: 'import', path: missing }] });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('does not exist');
    const real = path.join(ws.home, 'real.glb');
    await writeFile(real, 'x');
    const ok = await mcp.call('save_asset_plan', { id, items: [{ name: 'thing', action: 'import', path: real }] });
    expect(ok.isError, ok.text).toBe(false);
  });

  it('asset_import refuses an authored creature and an authored model without a subject', async () => {
    const id = await project();
    const base = { id, path: path.join(ws.home, 'x.glb'), name: 'Capuchin', tags: [], license: 'own work', origin: 'authored' };
    const creature = await mcp.call('asset_import', { ...base, subject: 'creature' });
    expect(creature.isError).toBe(true);
    expect(creature.text).toMatch(/Refused/);
    const none = await mcp.call('asset_import', base);
    expect(none.text).toMatch(/needs a subject/);
    const proc = await mcp.call('asset_create_procedural', { id, code: 'return new THREE.Group()', subject: 'creature', name: 'Dog', tags: [] });
    expect(proc.text).toMatch(/Refused/);
  });
});

describe('living things are found by name, not only by the subject Codex claims', () => {
  it('livingWord spots animals and people, and lets robots, statues and toys through', () => {
    expect(livingWord('monkey')).toBe('monkey');
    expect(livingWord('Banana Thief', ['capuchins', 'jungle'])).toBe('capuchin');
    expect(livingWord('the hero')).toBe('hero');
    expect(livingWord('robot monkey')).toBeNull();
    expect(livingWord('duck statue')).toBeNull();
    expect(livingWord('rubber duck')).toBeNull();
    expect(livingWord('banana')).toBeNull();
    expect(livingWord('baseball bat')).toBeNull();
    expect(livingWord('computer mouse')).toBeNull();
  });

  it('save_asset_plan refuses a monkey planned as a procedural or authored prop', async () => {
    const id = await project();
    const asProp = await mcp.call('save_asset_plan', { id, items: [{ name: 'monkey', action: 'author', subject: 'prop' }] });
    expect(asProp.isError).toBe(true);
    expect(asProp.text).toMatch(/living thing \("monkey"\)/);
    expect(asProp.text).toMatch(/robot monkey/);
    const noSubject = await mcp.call('save_asset_plan', { id, items: [{ name: 'Monkey', action: 'procedural' }] });
    expect(noSubject.isError).toBe(true);
    const robot = await mcp.call('save_asset_plan', { id, items: [{ name: 'robot monkey', action: 'author', subject: 'machine' }] });
    expect(robot.isError, robot.text).toBe(false);
  });

  it('asset_create_procedural refuses a creature by name even without a subject', async () => {
    const id = await project();
    const res = await mcp.call('asset_create_procedural', { id, code: 'return new THREE.Group()', name: 'Dog', tags: [] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Refused.*living thing/s);
  });

  it('an import of a monkey a script just wrote is refused at plan time and at import', async () => {
    const id = await project();
    const file = path.join(ws.home, 'monkey.glb');
    await copyFile(path.join(FIXTURES, 'library', 'box-01', 'model.glb'), file); // written by three.js GLTFExporter
    const plan = await mcp.call('save_asset_plan', { id, items: [{ name: 'monkey', action: 'import', path: file }] });
    expect(plan.isError).toBe(true);
    expect(plan.text).toMatch(/written by a script/);
    const imp = await mcp.call('asset_import', { id, path: file, name: 'Monkey', tags: [], license: 'CC0' });
    expect(imp.isError).toBe(true);
    expect(imp.text).toMatch(/written by a script.*living thing/s);
  });

  it('asset_import will not call a script-written file "downloaded" without the page it came from', async () => {
    const id = await project();
    const file = path.join(ws.home, 'crate.glb');
    await copyFile(path.join(FIXTURES, 'library', 'box-01', 'model.glb'), file);
    const res = await mcp.call('asset_import', { id, path: file, name: 'Crate', tags: [], license: 'CC0', origin: 'downloaded' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/sourceUrl/);
  });

  it('a script-written crate imported without an origin is recorded as authored, with a warning saying so (bakery)', async () => {
    const id = await project();
    const file = path.join(ws.home, 'crate.glb');
    await copyFile(path.join(FIXTURES, 'library', 'box-01', 'model.glb'), file);
    const res = await mcp.call('asset_import', { id, path: file, name: 'Crate', tags: [], license: 'own work' });
    expect(res.isError, res.text).toBe(false);
    expect(res.json().warnings[0]).toMatch(/recorded as "authored"/);
    expect((await readProjectAssets(id)).used.map((u) => u.origin)).toEqual(['authored']);
  });

  it('sourceFacts reads the generator and rig of a glb; Blender files are not script-written', async () => {
    const facts = await sourceFacts(path.join(FIXTURES, 'library', 'box-01', 'model.glb'));
    expect(facts).toMatchObject({ skinned: false, animated: false });
    expect(scriptWritten(facts)).toBe(true);
    expect(scriptWritten({ generator: 'Khronos glTF Blender I/O v4.2', skinned: true, animated: true })).toBe(false);
    expect(scriptWritten({ generator: null, skinned: false, animated: false })).toBe(true);
    expect(scriptWritten(null)).toBe(false);
  });
});

describe('asset_remove', () => {
  it('takes an asset off the video, refuses while the scene uses it, and errors for one the video does not use', async () => {
    const id = await project();
    await addUsed(id, { assetId: 'robot-old-01', origin: 'authored', usd: 0 });
    await addUsed(id, { assetId: 'robot-new-01', origin: 'authored', usd: 0 });
    await writeFile(path.join(projectDir(id), 'scene.json'), JSON.stringify({ objects: [{ id: 'r', asset: 'lib:robot-new-01' }] }));
    const used = await mcp.call('asset_remove', { id, assetId: 'robot-new-01' });
    expect(used.isError).toBe(true);
    expect(used.text).toContain('still uses');
    const ok = await mcp.call('asset_remove', { id, assetId: 'robot-old-01' });
    expect(ok.isError, ok.text).toBe(false);
    expect((await readProjectAssets(id)).used.map((u) => u.assetId)).toEqual(['robot-new-01']);
    const again = await mcp.call('asset_remove', { id, assetId: 'robot-old-01' });
    expect(again.text).toContain('does not use');
  });
});

describe('approval and status messages', () => {
  it('a refused approval names Codex Full access mode as the likely cause', async () => {
    const id = await project();
    await markDraft(id, 'assets' as never, 'h-assets');
    reply = { action: 'decline' };
    process.env.SHORTSMITH_CHECKPOINT_FORMS = 'all';
    const res = await mcp.call('approve_step', { id, step: 'assets' }).finally(() => delete process.env.SHORTSMITH_CHECKPOINT_FORMS);
    expect(res.text).toContain('Not approved by user');
    expect(res.text).toContain('Full access');
  });

  it('project_status reports the shortsmith version and whether the server matches the render page', async () => {
    const id = await project();
    const s = (await mcp.call('project_status', { id })).json();
    expect(s.shortsmith.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(s.shortsmith.upToDate).toBe(true);
    expect(s.shortsmith.page).toMatch(/^[0-9a-f]{8}$/);
    expect(s.shortsmith.page).toBe(s.shortsmith.server);
  });
});

describe('model warnings', () => {
  const info = (clips: Record<string, number>) =>
    glbInfoOf({
      nodes: [{ name: 'Hips' }, { name: 'Tail 01' }],
      accessors: Object.values(clips).map((sec) => ({ max: [sec] })),
      animations: Object.keys(clips).map((name, i) => ({ name, samplers: [{ input: i }] })),
    });

  it('reads node names and clip lengths from the glTF JSON', () => {
    const i = info({ Idle: 2.5, Punch: 0.8 });
    expect(i.nodes).toEqual(['Hips', 'Tail 01']);
    expect(i.clips).toEqual({ Idle: 2.5, Punch: 0.8 });
  });

  it('warns about heavy models, long clips and a clip as long as the narration', () => {
    expect(modelWarnings(info({ Idle: 2 }), 20_000)).toEqual([]);
    expect(modelWarnings(info({ Idle: 2 }), 151_187)[0]).toMatch(/151,187 triangles is heavy/);
    expect(modelWarnings(info({ Fight: 12 }), 1000)[0]).toMatch(/clip "Fight" lasts 12 s/);
    expect(modelWarnings(info({ BananaPerformance: 48.675 }), 1000, 48.7)[0]).toMatch(/length of the whole narration/);
  });
});
