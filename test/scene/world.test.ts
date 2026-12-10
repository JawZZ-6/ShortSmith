import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir, workspaceRoot } from '../../src/config.ts';
import { EFFECTS } from '../../src/scene/effects.ts';
import { SceneSchema } from '../../src/scene/schema.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { voidShots } from '../../src/scene/world-lint.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import { ensureBuiltinStyles, mergeMissing, readStyle, setProjectStyle } from '../../src/style/store.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('world');
});
afterEach(async () => {
  await ws.cleanup();
});

const backdrop = { id: 'world', custom: 'backdrop', transform: { position: [0, 0, 0] } };

describe('no void: every shot has a world', () => {
  it('a flat background colour is a void in every shot', () => {
    const scene = SceneSchema.parse(basicScene());
    expect(voidShots(scene).map((v) => v.shot)).toEqual(['s1', 's2']);
  });

  it('a backdrop, sweep, starfield or galaxy fills it; a ground alone does not', () => {
    for (const custom of ['backdrop', 'sweep', 'starfield', 'galaxy']) {
      const raw = basicScene();
      raw.objects.push({ ...backdrop, custom });
      expect(voidShots(SceneSchema.parse(raw)), custom).toEqual([]);
    }
    const raw = basicScene();
    raw.objects.push({ ...backdrop, custom: 'ground' });
    expect(voidShots(SceneSchema.parse(raw))).toHaveLength(2);
  });

  it('a shown HDRI sky is a world; one hidden behind a background colour is not', () => {
    const raw = basicScene();
    raw.environment = { hdri: 'lib:sky-kloofendal-01' };
    expect(voidShots(SceneSchema.parse(raw))).toEqual([]);
    raw.environment.background = '#000000';
    expect(voidShots(SceneSchema.parse(raw))).toHaveLength(2);
  });

  it('a backdrop that fades out during a shot leaves that shot a void', () => {
    const raw = basicScene();
    raw.objects.push({ ...backdrop, motion: [{ type: 'fade', from: 1, to: 0, start: 0.9, end: 1.05 }] });
    const scene = SceneSchema.parse(raw);
    expect(voidShots(scene).map((v) => v.shot)).toEqual(['s2']);
  });

  it('validate_scene fails a void shot once the project has a style, and suggests the style backdrop', async () => {
    const id = await makeProject(basicScene());
    const loose = await validateScene(id);
    expect(loose.ok).toBe(true);
    expect(loose.warnings?.some((w) => /no world behind it/.test(w.message))).toBe(true);

    await setProjectStyle(id, 'warm-film');
    const strict = await validateScene(id);
    expect(strict.ok).toBe(false);
    const err = strict.errors.find((e) => /no world behind it/.test(e.message))!;
    expect(err.path).toBe('camera[0]');
    expect(err.message).toMatch(/"custom":"backdrop"/);
    expect(err.message).toMatch(/#c9803f/);

    const raw = basicScene();
    raw.objects.push(backdrop);
    await writeFile(path.join(projectDir(id), 'scene.json'), JSON.stringify(raw));
    const fixed = await validateScene(id);
    expect(fixed.errors.filter((e) => /no world/.test(e.message))).toEqual([]);
  });
});

describe('world pieces', () => {
  it('backdrop, sweep and ground have defaults and reject bad params', () => {
    for (const name of ['backdrop', 'sweep', 'ground'] as const) expect(EFFECTS[name].safeParse({}).success, name).toBe(true);
    expect(EFFECTS.backdrop.safeParse({ glows: 99 }).success).toBe(false);
    expect(EFFECTS.ground.safeParse({ pattern: 'lava' }).success).toBe(false);
    expect(EFFECTS.sweep.safeParse({ colour: '#ffffff' }).success).toBe(false);
  });

  it('every built-in style has a world and the no-void rule; realism uses a photographed sky', async () => {
    for (const name of ['natural', 'warm-film', 'neon-night', 'clean-studio', 'storybook']) {
      const s = await readStyle(name);
      expect(s.scenery.world.backdrop, name).toBeDefined();
      expect(s.scenery.world.ground ?? s.scenery.world.sweep, name).toBeDefined();
      expect(s.rules.some((r) => /black void/.test(r)), name).toBe(true);
    }
    const realism = await readStyle('realism');
    expect(realism.scenery.world.backdrop).toBeUndefined();
    expect(realism.scenery.world.ground).toBeDefined();
    expect(realism.rules.some((r) => /black void/.test(r))).toBe(true);
  });

  it('a style world with bad params is refused', () => {
    expect(StyleSchema.safeParse({ name: 'x', scenery: { world: { backdrop: { glows: 'lots' } } } }).success).toBe(false);
    expect(StyleSchema.parse({ name: 'x' }).scenery.world).toEqual({});
  });
});

describe('built-in style updates', () => {
  it('mergeMissing adds missing sections, section fields and rules, and keeps every edit', () => {
    const mine = { name: 'a', description: 'mine', scenery: { sky: 'my sky' }, rules: ['my rule'] };
    const builtin = { name: 'a', description: 'theirs', scenery: { sky: 'their sky', world: { ground: {} } }, rules: ['new rule'], art: { look: 1 } };
    expect(mergeMissing(mine, builtin)).toEqual({
      name: 'a',
      description: 'mine',
      scenery: { sky: 'my sky', world: { ground: {} } },
      rules: ['my rule', 'new rule'],
      art: { look: 1 },
    });
  });

  it('an untouched copy is replaced by the new built-in; an edited copy keeps its edits', async () => {
    await ensureBuiltinStyles();
    const dir = path.join(workspaceRoot(), 'styles');
    const record = JSON.parse(await readFile(path.join(dir, '.builtin.json'), 'utf8'));
    // Pretend natural.json is the copy an older shortsmith wrote, never edited since.
    const older = JSON.parse(await readFile(path.join(dir, 'natural.json'), 'utf8'));
    older.scenery.sky = 'an older sky';
    const olderText = JSON.stringify(older, null, 2) + '\n';
    await writeFile(path.join(dir, 'natural.json'), olderText);
    const { createHash } = await import('node:crypto');
    record['natural.json'] = createHash('sha256').update(olderText).digest('hex');
    await writeFile(path.join(dir, '.builtin.json'), JSON.stringify(record));
    // storybook.json is edited by the user.
    const mine = JSON.parse(await readFile(path.join(dir, 'storybook.json'), 'utf8'));
    mine.scenery.sky = 'my own sky';
    delete mine.scenery.world;
    await writeFile(path.join(dir, 'storybook.json'), JSON.stringify(mine));

    await ensureBuiltinStyles();
    expect((await readStyle('natural')).scenery.sky).not.toBe('an older sky');
    const storybook = await readStyle('storybook');
    expect(storybook.scenery.sky).toBe('my own sky');
    expect(storybook.scenery.world.backdrop).toBeDefined();
  });
});
