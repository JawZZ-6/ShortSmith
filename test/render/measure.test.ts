// @gpu — measures a frame for the quality gate (ID pass and per-object statistics).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRenderer, type Renderer } from '../../src/render/browser.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { engineScene } from '../helpers/kit.ts';

describe('measure', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let r: Renderer;
  beforeAll(async () => {
    ws = await setupWorkspace('render-measure');
    r = await openRenderer(await makeProject(engineScene(), 'measure'));
  });
  afterAll(async () => {
    await r?.close();
    await ws.cleanup();
  });

  it('reports the engine as a subject with its share, box, tones, detail and geometry', async () => {
    const s = await r.measure(30, ['engine']);
    expect(s.time).toBeCloseTo(1, 6);
    expect(s.width).toBe(540);
    expect(s.height).toBe(960);
    expect(s.subjects.map((o) => o.id)).toEqual(['engine']);
    const e = s.subjects[0];
    expect(e.share).toBeGreaterThan(0.15);
    expect(e.share).toBeLessThan(0.6);
    for (const v of e.box) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(e.box[2]).toBeGreaterThan(e.box[0]);
    expect(e.box[3]).toBeGreaterThan(e.box[1]);
    expect(e.triangles).toBeGreaterThan(10000);
    expect(e.textured).toBe(true); // the kit wears its downloaded CC0 textures
    expect(e.detail).toBeGreaterThan(0);
    expect(e.lumP95).toBeGreaterThan(e.lumP05);
    expect(s.subjectShare).toBeCloseTo(e.share, 3);
    expect(s.captionBox).toBeNull();
    expect(s.captionOverlap).toBe(0);
  });

  it('gives the same numbers twice and leaves the colour frame untouched', async () => {
    const before = await r.frame(30);
    const a = await r.measure(30, ['engine']);
    const b = await r.measure(30, ['engine']);
    const after = await r.frame(30);
    expect(b).toEqual(a);
    expect(after.equals(before)).toBe(true);
  });

  it('reports no subjects when the engine is behind the camera', async () => {
    const scene = engineScene();
    scene.objects[1].transform.position = [1.07, 0.46, 2.76];
    const behind = await openRenderer(await makeProject(scene, 'measure-behind'));
    try {
      const s = await behind.measure(30, ['engine']);
      expect(s.subjects).toEqual([]);
      expect(s.subjectShare).toBe(0);
    } finally {
      await behind.close();
    }
  });
});
