import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { projectDir } from '../../src/config.ts';
import { writeSine } from '../helpers/media.ts';
import path from 'node:path';
import { validateScene } from '../../src/scene/validate.ts';
import { readAsset } from '../../src/library/read.ts';
import { basicScene, makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('validate');
});
afterEach(async () => {
  await ws.cleanup();
});

async function check(mutate: (s: any) => void) {
  const scene = basicScene();
  mutate(scene);
  return validateScene(await makeProject(scene));
}

function errorAt(result: { errors: { path: string; message: string }[] }, p: string) {
  const e = result.errors.find((x) => x.path === p);
  expect(e, `expected an error at ${p}, got ${JSON.stringify(result.errors)}`).toBeDefined();
  return e!;
}

describe('readAsset', () => {
  it('returns meta and the model path', async () => {
    const a = await readAsset('box-01');
    expect(a.meta.kind).toBe('object');
    expect(a.modelPath).toBe(path.join(ws.home, 'library', 'box-01', 'model.glb'));
  });
  it('rejects an unknown id with the id in the message', async () => {
    await expect(readAsset('nope')).rejects.toThrow(/nope/);
  });
});

describe('validateScene', () => {
  it('accepts the fixture scene', async () => {
    const r = await check(withWorld);
    expect(r).toEqual({ ok: true, errors: [] });
  });

  it('reports invalid JSON', async () => {
    const r = await validateScene(await makeProject('{ not json'));
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(/JSON/);
  });

  it('reports a missing library asset with its id', async () => {
    const r = await check((s) => (s.objects[0].asset = 'lib:nope'));
    expect(r.ok).toBe(false);
    expect(errorAt(r, 'objects[0].asset').message).toContain('nope');
  });

  it('reports a truncated model.glb as corrupt, naming the asset and path', async () => {
    const glb = path.join(ws.home, 'library', 'box-01', 'model.glb');
    const bytes = await readFile(glb);
    await writeFile(glb, bytes.subarray(0, bytes.length - 100));
    const r = await check(() => {});
    const e = errorAt(r, 'objects[0].asset');
    expect(e.message).toContain('corrupt');
    expect(e.message).toContain('box-01');
    expect(e.message).toContain(glb);
  });

  it('reports a model.glb without glTF magic as corrupt', async () => {
    await writeFile(path.join(ws.home, 'library', 'box-01', 'model.glb'), 'hello world, not a glb at all');
    const r = await check(() => {});
    expect(errorAt(r, 'objects[0].asset').message).toContain('corrupt');
  });

  it('rejects a shot that ends after the video, naming the shot', async () => {
    const r = await check((s) => (s.camera[1].to = 3));
    expect(errorAt(r, 'camera[1].to').message).toContain('s2');
  });

  it('rejects a zero-length shot', async () => {
    const r = await check((s) => {
      s.camera[0].to = 0;
      s.camera[1].from = 0;
    });
    expect(errorAt(r, 'camera[0]').message).toContain('zero length');
  });

  it('rejects overlapping shots, naming both', async () => {
    const r = await check((s) => (s.camera[1].from = 0.5));
    const e = errorAt(r, 'camera[1].from');
    expect(e.message).toContain('s1');
    expect(e.message).toContain('s2');
  });

  it('rejects a gap between shots, naming both', async () => {
    const r = await check((s) => (s.camera[1].from = 1.5));
    const e = errorAt(r, 'camera[1].from');
    expect(e.message).toContain('s1');
    expect(e.message).toContain('s2');
  });

  it('rejects camera coverage that does not start at 0 or reach the end', async () => {
    const r1 = await check((s) => (s.camera[0].from = 0.2));
    expect(errorAt(r1, 'camera[0].from').message).toContain('s1');
    const r2 = await check((s) => (s.camera[1].to = 1.8));
    expect(errorAt(r2, 'camera[1].to').message).toContain('s2');
  });

  it('rejects a path motion with fewer than 2 points', async () => {
    const r = await check((s) =>
      s.objects[0].motion.push({ type: 'path', points: [[0, 0, 0]], from: 0, to: 1, ease: 'linear' }),
    );
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.path.startsWith('objects[0].motion[1].points'))).toBe(true);
  });

  it('custom objects must be a built-in effect with valid params', async () => {
    const r = await check((s) => s.objects.push({ id: 'fx', custom: 'custom/fx.js', transform: { position: [0, 0, 0] } }));
    expect(errorAt(r, 'objects[1].custom').message).toContain('built in: galaxy, thruster, starfield');
    const bad = await check((s) => s.objects.push({ id: 'g', custom: 'galaxy', params: { arms: 9 }, transform: { position: [0, 0, 0] } }));
    expect(errorAt(bad, 'objects[1].params.arms').message).toMatch(/6/);
    const ok = await check((s) =>
      s.objects.push(
        { id: 'g', custom: 'galaxy', params: { shape: 'barred', radius: 20 }, transform: { position: [0, 0, -40] } },
        { id: 'f', custom: 'thruster', params: { throttle: [{ at: 0, value: 0 }, { at: 1, value: 1 }] }, transform: { position: [0, 0, 0] } },
        { id: 's', custom: 'starfield', transform: { position: [0, 0, 0] } },
      ),
    );
    expect(ok.errors).toEqual([]);
  });

  it('rejects a camera target naming an unknown object', async () => {
    const r = await check((s) => (s.camera[1].target = 'duck'));
    expect(errorAt(r, 'camera[1].target').message).toContain('duck');
  });

  it('rejects a lookAt motion naming an unknown object', async () => {
    const r = await check((s) => s.objects[0].motion.push({ type: 'lookAt', target: 'ghost' }));
    expect(errorAt(r, 'objects[0].motion[1].target').message).toContain('ghost');
  });

  it('rejects odd frame dimensions (yuv420p needs even sizes)', async () => {
    const r = await check((s) => (s.format.width = 1081));
    expect(errorAt(r, 'format.width').message).toMatch(/even/);
  });

  it('rejects a missing captions source file', async () => {
    const r = await check((s) => (s.captions = { style: 'bold-center', source: 'audio/words.json' }));
    expect(errorAt(r, 'captions.source').message).toContain('audio/words.json');
  });

  it('rejects a project file path that escapes the project folder', async () => {
    const r = await check((s) => (s.audio = { narration: '../../secret.wav' }));
    expect(errorAt(r, 'audio.narration').message).toMatch(/inside the project/);
  });

  it('rejects narration longer than the video (it would be cut off)', async () => {
    const scene = withWorld(basicScene());
    scene.audio = { narration: 'audio/narration.wav' };
    const id = await makeProject(scene);
    writeSine(path.join(projectDir(id), 'audio', 'narration.wav'), 3);
    const r = await validateScene(id);
    expect(errorAt(r, 'audio.narration').message).toMatch(/3(.0+)?s.*2s|cut off/);
  });

  it('accepts narration that fits inside the video', async () => {
    const scene = withWorld(basicScene());
    scene.audio = { narration: 'audio/narration.wav' };
    const id = await makeProject(scene);
    writeSine(path.join(projectDir(id), 'audio', 'narration.wav'), 1.5);
    expect(await validateScene(id)).toEqual({ ok: true, errors: [] });
  });

  it('rejects caption words that end after the video', async () => {
    const scene = basicScene();
    scene.captions = { style: 'bold-center', source: 'audio/words.json' };
    const id = await makeProject(scene);
    await mkdir(path.join(projectDir(id), 'audio'), { recursive: true });
    await writeFile(
      path.join(projectDir(id), 'audio', 'words.json'),
      JSON.stringify([{ text: 'hello', start: 0, end: 1 }, { text: 'late', start: 1.8, end: 2.6 }]),
    );
    expect(errorAt(await validateScene(id), 'captions.source').message).toContain('late');
  });

  it('rejects a second path motion on the same object', async () => {
    const r = await check((s) => {
      s.objects[0].motion = [
        { type: 'path', points: [[0, 0, 0], [1, 0, 0]], from: 0, to: 1 },
        { type: 'path', points: [[1, 0, 0], [2, 0, 0]], from: 1, to: 2 },
      ];
    });
    expect(errorAt(r, 'objects[0].motion[1]').message).toMatch(/one path/);
  });

  it('rejects duplicate object ids', async () => {
    const r = await check((s) => s.objects.push({ ...s.objects[0], motion: [] }));
    expect(errorAt(r, 'objects[1].id').message).toContain('box');
  });
});

describe('scene triangle budget', () => {
  it('warns when the models add up to more than the budget, naming the heaviest', async () => {
    const metaFile = path.join(process.env.SHORTSMITH_HOME!, 'library', 'box-01', 'meta.json');
    const meta = JSON.parse(await readFile(metaFile, 'utf8'));
    await writeFile(metaFile, JSON.stringify({ ...meta, stats: { height_m: 1, width_m: 1, depth_m: 1, triangles: 151_187 } }));
    const scene = withWorld(basicScene());
    const one = await validateScene(await makeProject(scene));
    expect(one.warnings ?? []).toEqual([]);
    scene.objects = [...scene.objects, ...[0, 1, 2].map((i) => ({ ...scene.objects[0], id: `monkey${i}` }))];
    const four = await validateScene(await makeProject(scene));
    expect(four.ok, JSON.stringify(four.errors)).toBe(true);
    expect(four.warnings?.[0].message).toMatch(/604,748 triangles.*Heaviest: box \(151,187\), monkey0/);
  });
});
