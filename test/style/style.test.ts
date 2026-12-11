import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir, workspaceRoot } from '../../src/config.ts';
import { stepInputs } from '../../src/project/inputs.ts';
import { applyStyle } from '../../src/style/apply.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import { planItemProblem } from '../../src/style/art.ts';
import { ensureBuiltinStyles, listStyles, readStyle, saveStyle, setProjectStyle } from '../../src/style/store.ts';
import { loadScene, validateScene } from '../../src/scene/validate.ts';
import { basicScene, makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('style');
});
afterEach(async () => {
  await ws.cleanup();
});

describe('style presets', () => {
  it('ships five built-in styles, copied into SHORTSMITH_HOME/styles', async () => {
    const names = (await listStyles()).map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(['natural', 'warm-film', 'neon-night', 'clean-studio', 'storybook']));
    await readFile(path.join(workspaceRoot(), 'styles', 'warm-film.json'), 'utf8');
  });

  it('ships the workshop look for machine explainers: photoreal, the colour code, lights, and kit parts allowed', async () => {
    expect((await listStyles()).map((s) => s.name)).toContain('workshop');
    const raw = JSON.parse(await readFile(path.join(workspaceRoot(), 'styles', 'workshop.json'), 'utf8'));
    const w = StyleSchema.parse(raw);
    expect(w.art.fidelity).toBe('photoreal');
    expect(w.toneMapping).toBe('AgX');
    expect(w.palette).toMatchObject({ air: '#4DA3FF', mix: '#F2A33A', exhaust: '#7A6A5C', oil: '#D4A017', coolant: '#2BB3A3', heat: '#E2412B', cut: '#c9452e' });
    expect(w.graphics.accent).toBe('#F2A33A');
    expect(w.lights?.key).toMatchObject({ direction: [-0.3, -1, -0.4], color: '#fff1e0', intensity: 2.8, softness: 0.3 });
    expect(w.lights?.rim).toMatchObject({ direction: [0.6, -0.2, 0.8], color: '#9cc8ff', intensity: 1.5 });
    expect(w.post.ao).toBe(0.8);
    expect(w.scenery.world.sweep).toBeDefined();
    expect(planItemProblem(w, { action: 'kit', subject: 'engine' } as never)).toBeNull();
    expect(w.rules.join(' ')).toMatch(/kit/);
  });

  it('never overwrites a user-edited style file', async () => {
    await ensureBuiltinStyles();
    const file = path.join(workspaceRoot(), 'styles', 'natural.json');
    const edited = { ...JSON.parse(await readFile(file, 'utf8')), description: 'mine' };
    await writeFile(file, JSON.stringify(edited));
    await ensureBuiltinStyles();
    expect((await readStyle('natural')).description).toBe('mine');
  });

  it('a project without style.json parses exactly as before', async () => {
    const id = await makeProject(basicScene());
    const s = await loadScene(id);
    expect(s.post).toBeUndefined();
    expect(s.environment.exposure).toBe(1);
    expect(s.camera[0].fov).toBe(40);
  });

  it('fills what the scene leaves out and keeps what it sets, including zeros', () => {
    const style = StyleSchema.parse({ description: 'x', environment: { exposure: 1.2 }, toneMapping: 'AgX', post: { bloom: 0.3, grain: 0.4 }, fov: { min: 20, max: 50, default: 30 } });
    const raw = basicScene();
    raw.post = { bloom: 0 };
    delete raw.camera[1].fov;
    const { scene } = applyStyle(raw, style) as { scene: any };
    expect(scene.environment.exposure).toBe(1); // set by the scene
    expect(scene.post.bloom).toBe(0);
    expect(scene.post.grain).toBe(0.4);
    expect(scene.post.toneMapping).toBe('AgX');
    expect(scene.camera[1].fov).toBe(30);
    expect(scene.camera[0].fov).toBe(40);
    expect(raw.post.grain).toBeUndefined(); // the input is not mutated
  });

  it('warns (never errors) about off-style choices', () => {
    const style = StyleSchema.parse({ description: 'x', fov: { min: 20, max: 50, default: 30 }, toneMapping: 'AgX', environment: { exposure: 1 } });
    const raw = basicScene();
    raw.camera[0].fov = 90;
    raw.environment.exposure = 2;
    raw.post = { toneMapping: 'ACES' };
    const { warnings } = applyStyle(raw, style);
    expect(warnings.map((w) => w.path)).toEqual(expect.arrayContaining(['camera[0].fov', 'environment.exposure', 'post.toneMapping']));
  });

  it('project_set_style snapshots the style into style.json, which is a scene input', async () => {
    const id = await makeProject(withWorld(basicScene()));
    await setProjectStyle(id, 'warm-film');
    const snap = JSON.parse(await readFile(path.join(projectDir(id), 'style.json'), 'utf8'));
    expect(snap.name).toBe('warm-film');
    expect(stepInputs('scene')).toContain('style.json');
    const s = await loadScene(id);
    expect(s.post?.grain).toBeGreaterThan(0);
    const r = await validateScene(id);
    expect(r.ok).toBe(true);
  });

  it('style_save validates; unknown styles are refused with the list', async () => {
    await expect(saveStyle('my-look', { description: 'mine', toneMapping: 'Bogus' } as never)).rejects.toThrow(/toneMapping/);
    await saveStyle('my-look', { description: 'mine', palette: { ink: '#112233' } });
    expect((await readStyle('my-look')).palette.ink).toBe('#112233');
    await expect(readStyle('nope')).rejects.toThrow(/natural/);
  });

  it('the style tools work over MCP', async () => {
    const mcp = await connect();
    try {
      const list = (await mcp.call('style_list', {})).json();
      expect(list.styles.length).toBeGreaterThanOrEqual(5);
      const id = await makeProject(basicScene());
      const res = await mcp.call('project_set_style', { id, style: 'neon-night' });
      expect(res.isError).toBe(false);
      expect(res.json().style.name).toBe('neon-night');
    } finally {
      await mcp.close();
    }
  });
});

describe('ambient occlusion from the style', () => {
  it('fills post.ao from the style and keeps an author\'s own value, zero included', () => {
    const style = StyleSchema.parse({ name: 'ao', post: { ao: 0.8 } });
    const filled = applyStyle({ objects: [], camera: [] }, style).scene as { post: { ao?: number } };
    expect(filled.post.ao).toBe(0.8);
    const own = applyStyle({ objects: [], camera: [], post: { ao: 0 } }, style).scene as { post: { ao?: number } };
    expect(own.post.ao).toBe(0);
  });
});

describe('environment light strength from the style', () => {
  it('fills environment.intensity and keeps an author\'s own', () => {
    const style = StyleSchema.parse({ name: 'dim', environment: { intensity: 0.35 } });
    const filled = applyStyle({ objects: [], camera: [] }, style).scene as { environment: { intensity?: number } };
    expect(filled.environment.intensity).toBe(0.35);
    const own = applyStyle({ objects: [], camera: [], environment: { intensity: 1 } }, style).scene as { environment: { intensity?: number } };
    expect(own.environment.intensity).toBe(1);
  });
});
