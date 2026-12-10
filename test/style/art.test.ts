import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { workspaceRoot } from '../../src/config.ts';
import { lookOf, lookProblem, planItemProblem, promptProblems, storyboardStyleWarnings, styleBrief } from '../../src/style/art.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import { ensureBuiltinStyles, listStyles, readStyle, setProjectStyle } from '../../src/style/store.ts';
import { applyStyle } from '../../src/style/apply.ts';
import { assetWarnings } from '../../src/scene/asset-lint.ts';
import { readProjectAssets } from '../../src/assets/project-assets.ts';
import { approveStep, markDraft } from '../../src/project/state.ts';
import { SceneSchema } from '../../src/scene/schema.ts';
import { basicScene, setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('art');
});
afterEach(async () => {
  await ws.cleanup();
});

const photoreal = () => StyleSchema.parse({ name: 'real', art: { fidelity: 'photoreal', promptMust: ['photorealistic', 'realistic'], promptAvoid: ['cartoon', 'low-poly'] } });
const stylized = () => StyleSchema.parse({ name: 'toon', art: { fidelity: 'stylized', promptAvoid: ['photorealistic', 'realistic'] } });

async function setMeta(id: string, patch: Record<string, unknown>) {
  const file = path.join(ws.home, 'library', id, 'meta.json');
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), ...patch }));
}

describe('built-in styles', () => {
  it('ship seven looks; realism is photoreal and storybook is stylized; every one has scenery and rules', async () => {
    const list = await listStyles();
    const by = Object.fromEntries(list.map((s) => [s.name, s]));
    expect(Object.keys(by)).toEqual(expect.arrayContaining(['realism', 'natural', 'warm-film', 'neon-night', 'clean-studio', 'storybook', 'workshop']));
    expect(by.realism.fidelity).toBe('photoreal');
    expect(by.storybook.fidelity).toBe('stylized');
    for (const name of ['realism', 'natural', 'warm-film', 'neon-night', 'clean-studio', 'storybook', 'workshop']) {
      const s = await readStyle(name);
      expect(s.art.models, name).not.toBe('');
      expect(s.scenery.lighting, name).not.toBe('');
      expect(s.scenery.ground, name).not.toBe('');
      expect(s.scenery.framing, name).not.toBe('');
      expect(s.rules.length, name).toBeGreaterThanOrEqual(3);
    }
    const realism = await readStyle('realism');
    expect(realism.art.heroNeedsTextures).toBe(true);
    expect(realism.scenery.requireHdri).toBe(true);
  });

  it('an older copy of a built-in style gets the new sections; the fields it has are kept', async () => {
    await ensureBuiltinStyles();
    const file = path.join(workspaceRoot(), 'styles', 'warm-film.json');
    const old = JSON.parse(await readFile(file, 'utf8'));
    delete old.art;
    delete old.scenery;
    delete old.rules;
    old.description = 'my warm film';
    await writeFile(file, JSON.stringify(old));
    await ensureBuiltinStyles();
    const s = await readStyle('warm-film');
    expect(s.description).toBe('my warm film');
    expect(s.scenery.lighting).toMatch(/golden/i);
    expect(s.rules.length).toBeGreaterThan(0);
  });
});

describe('look rules', () => {
  it('infers the look from the source', () => {
    expect(lookOf({ kind: 'object', source: 'polyhaven' })).toBe('photoreal');
    expect(lookOf({ kind: 'object', source: 'polypizza' })).toBe('stylized');
    expect(lookOf({ kind: 'object', source: 'procedural' })).toBe('code-built');
    expect(lookOf({ kind: 'object', source: 'procedural', character: { rig: 'mixamo', bones: [], clips: {} } })).toBe('stylized');
    expect(lookOf({ kind: 'object', source: 'user' })).toBeNull();
    expect(lookOf({ kind: 'object', source: 'user', look: 'photoreal' })).toBe('photoreal');
    expect(lookOf({ kind: 'hdri', source: 'polyhaven' })).toBeNull();
  });

  it('photoreal refuses stylized models and code-built heroes or props; stylized refuses scans; any allows all', () => {
    expect(lookProblem(photoreal(), 'stylized')).toMatch(/toy/);
    expect(lookProblem(photoreal(), 'code-built')).toBeNull();
    expect(lookProblem(photoreal(), 'code-built', { hero: true })).toMatch(/main subject/);
    expect(lookProblem(photoreal(), 'code-built', { subject: 'machine' })).toMatch(/only as scenery/);
    expect(lookProblem(photoreal(), 'code-built', { subject: 'scenery' })).toBeNull();
    expect(lookProblem(photoreal(), 'photoreal', { hero: true })).toBeNull();
    expect(lookProblem(stylized(), 'photoreal')).toMatch(/clashes/);
    expect(lookProblem(stylized(), 'stylized')).toBeNull();
    expect(lookProblem(StyleSchema.parse({}), 'stylized')).toBeNull();
  });

  it('checks text-to-3D prompts against the look, by whole words', () => {
    expect(promptProblems(photoreal(), 'a photorealistic rocket')).toEqual([]);
    expect(promptProblems(photoreal(), 'a rocket')[0]).toMatch(/needs the prompt to say/);
    expect(promptProblems(photoreal(), 'a realistic low-poly rocket')[0]).toMatch(/"low-poly"/);
    expect(promptProblems(stylized(), 'a photorealistic rocket')[0]).toMatch(/"photorealistic"/);
    expect(promptProblems(stylized(), 'an unrealistic cartoon rocket')).toEqual([]); // "realistic" inside a word does not count
  });

  it('plan items: photoreal refuses Poly Pizza, the builder and code-built props; imports must say their look', () => {
    const s = photoreal();
    expect(planItemProblem(s, { action: 'polypizza' })).toMatch(/toy/);
    expect(planItemProblem(s, { action: 'character' })).toMatch(/toy/);
    expect(planItemProblem(s, { action: 'procedural', subject: 'prop' })).toMatch(/only as scenery/);
    expect(planItemProblem(s, { action: 'procedural', subject: 'scenery' })).toBeNull();
    expect(planItemProblem(s, { action: 'import' })).toMatch(/say what this model looks like/);
    expect(planItemProblem(s, { action: 'import', look: 'photoreal' })).toBeNull();
    expect(planItemProblem(s, { action: 'polyhaven' })).toBeNull();
    expect(planItemProblem(s, { action: 'reuse' }, 'stylized')).toMatch(/toy/);
  });

  it('warns about shots that use words the look avoids', () => {
    const s = StyleSchema.parse({ name: 'real', scenery: { avoid: ['cartoon', 'low poly'] } });
    const sb = {
      version: 1 as const,
      shots: [
        { id: 's1', from: 0, to: 3, narration: '', onScreen: 'a cartoon rocket on the pad', camera: { type: 'static' as const }, assets: ['rocket'] },
        { id: 's2', from: 3, to: 6, narration: '', onScreen: 'the real rocket lifts off', camera: { type: 'static' as const }, assets: ['rocket'] },
      ],
    };
    const w = storyboardStyleWarnings(s, sb);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/shot "s1" says "cartoon"/);
  });

  it('the brief carries what each step needs', async () => {
    const s = await readStyle('realism');
    const assets = styleBrief(s, 'assets');
    expect(assets).toMatchObject({ name: 'realism', fidelity: 'photoreal' });
    expect((assets.art as Record<string, unknown>).promptMust).toBeDefined();
    const sb = styleBrief(s, 'storyboard');
    expect((sb.scenery as Record<string, unknown>).lighting).toMatch(/HDRI/);
  });

  it('requireHdri warns about a scene with no HDRI or a background hiding it', () => {
    const s = StyleSchema.parse({ name: 'real', scenery: { requireHdri: true } });
    const raw = basicScene();
    delete raw.environment.hdri;
    expect(applyStyle(raw, s).warnings.map((w) => w.path)).toContain('environment.hdri');
    const raw2 = basicScene();
    raw2.environment = { ...raw2.environment, hdri: 'lib:sky-kloofendal-01', background: '#000000' };
    expect(applyStyle(raw2, s).warnings.map((w) => w.path)).toContain('environment.background');
  });
});

describe('scene checks with a style', () => {
  it('a stylized model as a hero in a photoreal look is warned about, also in the background', async () => {
    await setMeta('box-01', { source: 'polypizza', stats: { height_m: 1, width_m: 1, depth_m: 1, triangles: 9000 } });
    const raw = basicScene();
    const scene = SceneSchema.parse(raw);
    const heroWarnings = await assetWarnings(scene, photoreal());
    expect(heroWarnings.some((w) => /toy/.test(w.message))).toBe(true);
    expect(await assetWarnings(scene, StyleSchema.parse({}))).not.toContainEqual(expect.objectContaining({ message: expect.stringMatching(/toy/) }));
  });

  it('heroNeedsTextures flags an untextured photoreal hero', async () => {
    await setMeta('box-01', { source: 'user', look: 'photoreal', stats: { height_m: 1, width_m: 1, depth_m: 1, triangles: 9000 } });
    await setMeta('sphere-01', { source: 'user', look: 'photoreal', stats: { height_m: 1, width_m: 1, depth_m: 1, triangles: 9000 } });
    const scene = SceneSchema.parse(basicScene());
    const style = StyleSchema.parse({ name: 'real', art: { fidelity: 'photoreal', heroNeedsTextures: true } });
    const w = await assetWarnings(scene, style);
    expect(w.some((x) => /has no textures/.test(x.message))).toBe(true);
  });
});

describe('asset tools follow the style', () => {
  let mcp: Awaited<ReturnType<typeof connect>>;
  beforeEach(async () => {
    mcp = await connect({}, { elicitation: { form: {} } });
  });
  afterEach(async () => {
    await mcp.close();
  });

  async function project(style?: string): Promise<string> {
    const { id } = (await mcp.call('project_create', { name: 'art' })).json();
    for (const s of ['script', 'narration', 'storyboard']) {
      await markDraft(id, s as never, `h-${s}`);
      await approveStep(id, s as never);
    }
    if (style) await setProjectStyle(id, style);
    return id;
  }

  it('realism refuses a Poly Pizza item and a toy-like prompt; offStyle lets one through and the approval shows it', async () => {
    const id = await project('realism');
    const pp = await mcp.call('save_asset_plan', { id, items: [{ name: 'rocket', action: 'polypizza', polypizzaId: 'abc' }] });
    expect(pp.isError).toBe(true);
    expect(pp.text).toMatch(/toy/);
    const prompt = await mcp.call('save_asset_plan', { id, items: [{ name: 'rocket', action: 'procedural', subject: 'scenery' }, { name: 'x', action: 'reuse', assetId: 'sky-kloofendal-01' }] });
    expect(prompt.isError, prompt.text).toBe(false);
    expect(prompt.json().style).toMatchObject({ name: 'realism', fidelity: 'photoreal' });

    const ok = await mcp.call('save_asset_plan', {
      id,
      items: [{ name: 'rocket', action: 'polypizza', polypizzaId: 'abc', offStyle: 'no realistic rocket model exists; it is tiny in the far background' }],
    });
    expect(ok.isError, ok.text).toBe(false);
    expect(ok.json().offStyle[0].name).toBe('rocket');
    expect((await readProjectAssets(id)).plan!.items[0].offStyle).toMatch(/no realistic rocket/);
  });

  it('realism refuses an import item that does not say its look, and reusing a code-built library model as a prop', async () => {
    const id = await project('realism');
    const imp = await mcp.call('save_asset_plan', { id, items: [{ name: 'rocket', action: 'import', path: path.join(ws.home, 'library', 'box-01', 'model.glb') }] });
    expect(imp.isError).toBe(true);
    expect(imp.text).toMatch(/needs look/);
    const res = await mcp.call('use_asset', { id, assetId: 'box-01' });
    expect(res.isError).toBe(false); // code-built in the library: fine as scenery, the scene check holds heroes
    await setMeta('sphere-01', { source: 'polypizza' });
    const toy = await mcp.call('use_asset', { id, assetId: 'sphere-01' });
    expect(toy.isError).toBe(true);
    expect(toy.text).toMatch(/Refused by this video's style/);
  });

  it('a photoreal import with no textures is refused and not added to the video', async () => {
    const id = await project('realism');
    const res = await mcp.call('asset_import', {
      id,
      path: path.join(ws.home, 'library', 'box-01', 'model.glb'),
      name: 'Rocket',
      tags: ['rocket'],
      license: 'CC0-1.0',
      sourceUrl: 'https://example.com/rocket',
      look: 'photoreal',
    });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/no textures/);
    expect((await readProjectAssets(id)).used).toEqual([]);
  });

  it('storybook refuses a photoreal prompt; a project without a style is told to choose one', async () => {
    const id = await project('storybook');
    const prev = process.env.SHORTSMITH_TEXT_TO_3D;
    process.env.SHORTSMITH_TEXT_TO_3D = 'on';
    try {
      const res = await mcp.call('save_asset_plan', { id, items: [{ name: 'rocket', action: 'generate', prompt: 'a photorealistic rocket' }] });
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/photorealistic/);
    } finally {
      if (prev === undefined) delete process.env.SHORTSMITH_TEXT_TO_3D;
      else process.env.SHORTSMITH_TEXT_TO_3D = prev;
    }
    const plain = await project();
    const r = await mcp.call('save_asset_plan', { id: plain, items: [{ name: 'sky', action: 'reuse', assetId: 'sky-kloofendal-01' }] });
    expect(r.json().styleNote).toMatch(/no style/);
  });

  it('asset_search with the project id marks hits by the look', async () => {
    const id = await project('realism');
    await setMeta('sphere-01', { source: 'polypizza' });
    const res = (await mcp.call('asset_search', { query: 'sphere', id })).json();
    const hit = res.hits.find((h: { id: string }) => h.id === 'sphere-01');
    expect(hit.fitsStyle).toBe(false);
    expect(hit.look).toBe('stylized');
  });
});
