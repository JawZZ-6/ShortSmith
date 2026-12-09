import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SceneSchema, type Scene } from '../../src/scene/schema.ts';
import { evaluateScene } from '../../src/runtime/evaluate.ts';
import { blurSampleTimes, focusDistanceAt, handheldOffset } from '../../src/runtime/camera-feel.ts';
import { openRenderer } from '../../src/render/browser.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { pngPixels } from '../helpers/png.ts';

function scene(partial: Record<string, unknown> = {}): Scene {
  return SceneSchema.parse({
    version: 1,
    format: { width: 1080, height: 1920, fps: 30, duration: 4 },
    objects: [
      { id: 'near', asset: 'lib:box-01', transform: { position: [0, 0, 1] } },
      { id: 'far', asset: 'lib:box-01', transform: { position: [0, 0, -4] } },
    ],
    camera: [
      { shot: 's1', from: 0, to: 2, type: 'static', position: [0, 0, 5], lookAt: [0, 0, 0] },
      { shot: 's2', from: 2, to: 4, type: 'static', position: [0, 0, 6], lookAt: [0, 0, 0] },
    ],
    ...partial,
  });
}

describe('handheld camera', () => {
  it('is deterministic, bounded by its intensity, and zero at intensity 0', () => {
    expect(handheldOffset('s1', 1.234, 0.7)).toEqual(handheldOffset('s1', 1.234, 0.7));
    expect(handheldOffset('s1', 1.234, 0.7)).not.toEqual(handheldOffset('s2', 1.234, 0.7));
    for (let i = 0; i < 200; i++) {
      const o = handheldOffset('shot', i * 0.05, 1);
      for (const v of o.position) expect(Math.abs(v)).toBeLessThanOrEqual(0.015 + 1e-12);
      expect(Math.abs(o.yaw)).toBeLessThanOrEqual((0.6 * Math.PI) / 180 + 1e-12);
      expect(Math.abs(o.pitch)).toBeLessThanOrEqual((0.6 * Math.PI) / 180 + 1e-12);
    }
    const zero = handheldOffset('s1', 2, 0);
    expect(zero.position.every((v) => v === 0) && zero.yaw === 0 && zero.pitch === 0).toBe(true);
  });
  it('moves a handheld shot smoothly; a locked-off shot does not move', () => {
    const s = scene({ camera: [{ shot: 's1', from: 0, to: 4, type: 'static', position: [0, 0, 5], lookAt: [0, 0, 0], handheld: 1 }] });
    const a = evaluateScene(s, 1).camera.position;
    const b = evaluateScene(s, 1 + 1 / 30).camera.position;
    expect(a).not.toEqual([0, 0, 5]);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(0.003);
    expect(evaluateScene(scene(), 1).camera.position).toEqual([0, 0, 5]);
  });
});

describe('focus pulls', () => {
  it('a single focus object keeps focus on it', () => {
    const s = scene({ post: { dof: { focus: 'near' } } });
    expect(focusDistanceAt(s, evaluateScene(s, 1), {})).toBeCloseTo(4, 6);
  });
  it('keys pull focus from one object to another over the pull time', () => {
    const s = scene({ post: { dof: { focus: [{ at: 0, target: 'near' }, { at: 1, target: 'far', pull: 0.5 }] } } });
    const d = (t: number) => focusDistanceAt(s, evaluateScene(s, t), {});
    expect(d(0.5)).toBeCloseTo(4, 6);
    expect(d(1.25)).toBeGreaterThan(4.5);
    expect(d(1.25)).toBeLessThan(8.5);
    expect(d(1.6)).toBeCloseTo(9, 6);
  });
});

describe('motion blur sample times', () => {
  it('spreads N samples over the shutter, centred on the frame', () => {
    const s = scene({ post: { shutter: 180, motionBlurSamples: 4 } });
    const ts = blurSampleTimes(s, 30);
    expect(ts).toHaveLength(4);
    expect((ts[0] + ts[3]) / 2).toBeCloseTo(1, 9);
    expect(ts[3] - ts[0]).toBeCloseTo((0.5 / 30) * 0.75, 9);
  });
  it('never crosses a cut: samples stay inside the shot active at the frame', () => {
    const s = scene({ post: { shutter: 360, motionBlurSamples: 8 } });
    for (const t of blurSampleTimes(s, 60)) expect(t).toBeGreaterThanOrEqual(2);
    for (const t of blurSampleTimes(s, 59)) expect(t).toBeLessThan(2);
  });
  it('shutter 0 (or one sample) is a single sample at the frame time', () => {
    expect(blurSampleTimes(scene({ post: { shutter: 0 } }), 15)).toEqual([0.5]);
    expect(blurSampleTimes(scene(), 15)).toEqual([0.5]);
  });
  it('skips the sub-frames when nothing moves on screen during the shutter (a style with blur costs nothing on still shots)', () => {
    const still = scene({ post: { shutter: 180, motionBlurSamples: 6 } });
    expect(blurSampleTimes(still, 30, { motionCheck: {} })).toEqual([1]);
    const moving = scene({
      post: { shutter: 180, motionBlurSamples: 6 },
      objects: [{ id: 'near', asset: 'lib:box-01', transform: { position: [0, 0, 1] }, motion: [{ type: 'path', points: [[0, 0, 0], [3, 0, 0]], from: 0, to: 2, ease: 'linear' }] }],
    });
    expect(blurSampleTimes(moving, 30, { motionCheck: {} })).toHaveLength(6);
    const panning = scene({
      post: { shutter: 180, motionBlurSamples: 6 },
      camera: [{ shot: 's1', from: 0, to: 4, type: 'orbit', target: [0, 0, 0], distance: 5, height: 1, angle: 0, speed: 0.5 }],
    });
    expect(blurSampleTimes(panning, 30, { motionCheck: {} })).toHaveLength(6);
  });
});

// @gpu
describe('motion blur in the renderer', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => {
    ws = await setupWorkspace('blur');
  });
  afterAll(async () => {
    await ws.cleanup();
  });

  /** Columns of the centre row that differ clearly from the background. */
  async function coveredColumns(shutter: number | undefined): Promise<{ count: number; png: Buffer }> {
    const s = basicScene();
    s.format.duration = 1;
    s.camera = [{ shot: 's1', from: 0, to: 1, type: 'static', position: [0, 0.5, 6], lookAt: [0, 0.5, 0], fov: 40 }];
    s.objects[0].motion = [{ type: 'path', points: [[-2, 0, 0], [2, 0, 0]], from: 0, to: 1, ease: 'linear' }];
    s.objects[0].transform.scale = 0.4;
    if (shutter !== undefined) s.post = { shutter, motionBlurSamples: 8 };
    const r = await openRenderer(await makeProject(s, `blur ${shutter}`));
    try {
      const png = await r.frame(15);
      const px = pngPixels(png);
      const bg = px.at(2, 980);
      let count = 0;
      for (let x = 0; x < px.width; x++) {
        const c = px.at(x, 1010);
        if (Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]) > 12) count++;
      }
      return { count, png };
    } finally {
      await r.close();
    }
  }

  it('shutter 180 smears a fast object along its motion; shutter 0 renders exactly the unblurred frame', async () => {
    const plain = await coveredColumns(undefined);
    const off = await coveredColumns(0);
    const on = await coveredColumns(180);
    expect(Buffer.compare(plain.png, off.png)).toBe(0);
    expect(on.count).toBeGreaterThan(plain.count + 20);
  });
});
