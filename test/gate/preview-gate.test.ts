// @gpu — preview_frames measures the gated frames and writes previews/quality.json.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectDir } from '../../src/config.ts';
import { previewFrames } from '../../src/render/preview.ts';
import { readQuality, sceneHash } from '../../src/gate/store.ts';
import { hashFile } from '../../src/tools/util.ts';
import { engineScene } from '../helpers/kit.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';

describe('preview_frames quality report', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => (ws = await setupWorkspace('preview-gate')));
  afterAll(async () => ws.cleanup());

  it('always renders the gated frames and reports on every file', async () => {
    const id = await makeProject(engineScene(), 'gate-ok');
    const r = await previewFrames(id, [0.5]);
    expect(r.gated).toEqual([1]);
    expect(r.files.map((f) => path.basename(f))).toEqual(['t0.5.png', 't1.png']);
    const q = await readQuality(id);
    expect(q).not.toBeNull();
    expect(q!.sceneHash).toBe(await sceneHash(id));
    expect(q!.frames.map((f) => f.file)).toEqual(r.files);
    for (const f of q!.frames) expect(f.sha256).toBe(await hashFile(f.file));
    expect(q!.real).toBe(true);
    expect(r.quality.pass).toBe(q!.pass);
    const onDisk = JSON.parse(await readFile(path.join(projectDir(id), 'previews', 'quality.json'), 'utf8'));
    expect(onDisk.sceneHash).toBe(q!.sceneHash);
  });

  it('a tiny engine fails fill and the report fails', async () => {
    const scene = engineScene();
    scene.objects[1].transform.scale = 0.2;
    const id = await makeProject(scene, 'gate-tiny');
    const r = await previewFrames(id, [1]);
    expect(r.files.length).toBe(1);
    expect(r.quality.pass).toBe(false);
    const fill = r.quality.failing[0].checks.find((c) => c.name === 'fill');
    expect(fill?.message).toMatch(/"engine" covers/);
    expect((await readQuality(id))!.pass).toBe(false);
  });
});
