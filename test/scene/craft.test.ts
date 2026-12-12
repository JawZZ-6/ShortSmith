import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SceneSchema, type Scene } from '../../src/scene/schema.ts';
import { EFFECTS, isEffect, keyedAt } from '../../src/scene/effects.ts';
import { motionWarnings } from '../../src/scene/motion-lint.ts';
import { assetWarnings } from '../../src/scene/asset-lint.ts';
import { framingReport, type ScreenBox } from '../../src/render/framing.ts';
import { sizeWarning } from '../../src/assets/sizes.ts';
import { flatCardWarning } from '../../src/assets/flat.ts';
import { evaluateScene } from '../../src/runtime/evaluate.ts';
import { glbInfo } from '../../src/library/glb-info.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';

function scene(partial: Record<string, unknown>): Scene {
  return SceneSchema.parse({
    version: 1,
    format: { width: 1080, height: 1920, fps: 30, duration: 9 },
    objects: [{ id: 'a', asset: 'lib:box-01', transform: { position: [0, 0, 0] } }],
    camera: [{ shot: 's1', from: 0, to: 9, type: 'static', position: [0, 0, 5], lookAt: [0, 0, 0] }],
    ...partial,
  });
}

const T = { position: [0, 0, 0] };

const still = (shot: string, from: number, to: number, extra: Record<string, unknown> = {}) => ({
  shot,
  from,
  to,
  type: 'static',
  position: [0, 0, 5],
  lookAt: [0, 0, 0],
  ...extra,
});

describe('built-in effect params', () => {
  it('knows the built-in effects and fills defaults', () => {
    expect(Object.keys(EFFECTS).sort()).toEqual(['backdrop', 'galaxy', 'ground', 'place', 'planet', 'starfield', 'sweep', 'thruster']);
    expect(isEffect('galaxy')).toBe(true);
    expect(isEffect('toString')).toBe(false);
    expect(EFFECTS.galaxy.parse({}).shape).toBe('spiral');
    expect(EFFECTS.planet.parse({ surface: 'gas' }).surface).toBe('gas');
  });
  it('rejects unknown keys and bad colours', () => {
    expect(EFFECTS.galaxy.safeParse({ colour: '#ffffff' }).success).toBe(false);
    expect(EFFECTS.thruster.safeParse({ color: 'blue' }).success).toBe(false);
    expect(EFFECTS.thruster.safeParse({ throttle: 2 }).success).toBe(false);
  });
});

describe('keyedAt', () => {
  const keys = [
    { at: 1, value: 0 },
    { at: 2, value: 1 },
  ];
  it('holds before the first key and after the last, eases between', () => {
    expect(keyedAt(0.4, 5)).toBe(0.4);
    expect(keyedAt(keys, 0)).toBe(0);
    expect(keyedAt(keys, 3)).toBe(1);
    expect(keyedAt(keys, 1.5)).toBeCloseTo(0.5, 6);
    expect(keyedAt(keys, 1.25)).toBeLessThan(0.25); // smoothstep starts gently
  });
});

describe('framingReport', () => {
  const box = (id: string, x0: number, y0: number, x1: number, y1: number, extra: Partial<ScreenBox> = {}): ScreenBox => ({
    id,
    x0,
    y0,
    x1,
    y1,
    rawArea: (x1 - x0) * (y1 - y0),
    surrounds: false,
    ...extra,
  });
  it('is quiet for a subject that fills the frame', () => {
    const r = framingReport(1, [box('hero', 0.2, 0.25, 0.8, 0.7)])!;
    expect(r.subjectHeight).toBeCloseTo(0.45, 3);
    expect(r.biggestId).toBe('hero');
    expect(r.warning).toBeUndefined();
  });
  it('warns when the subject is small in a tall frame', () => {
    expect(framingReport(2, [box('ship', 0.4, 0.45, 0.6, 0.52)])!.warning).toMatch(/At 2s.*"ship".*empty/);
  });
  it('does not warn for a small subject in front of a backdrop that fills the frame', () => {
    const r = framingReport(2, [box('ship', 0.4, 0.45, 0.6, 0.52), box('planet', 0, 0.3, 1, 1, { rawArea: 3 })])!;
    expect(r.warning).toBeUndefined();
    expect(r.biggestId).toBe('ship');
  });
  it('flags the safe zones and the caption line', () => {
    expect(framingReport(1, [box('cup', 0.2, 0.8, 0.8, 0.98)])!.warning).toMatch(/bottom strip/);
    expect(framingReport(1, [box('cup', 0.86, 0.55, 0.99, 0.75)])!.warning).toMatch(/like\/comment/);
    expect(framingReport(1, [box('cup', 0.2, 0.6, 0.8, 0.8)], 0.7)!.warning).toMatch(/captions/);
  });
  it('returns null when nothing but backdrops is on screen', () => {
    expect(framingReport(1, [box('sky', 0, 0, 1, 1, { surrounds: true })])).toBeNull();
  });
});

describe('motionWarnings', () => {
  it('flags a slideshow and still-to-still cuts, not pushed shots', () => {
    const frozen = scene({ camera: [still('a', 0, 3), still('b', 3, 6), still('c', 6, 9)] });
    const w = motionWarnings(frozen);
    expect(w.find((x) => x.path === 'camera')?.message).toMatch(/slideshow/);
    expect(w.filter((x) => /slide change/.test(x.message))).toHaveLength(2);
    const pushed = scene({ camera: [still('a', 0, 3, { push: 0.1 }), still('b', 3, 6, { push: 0.1 }), still('c', 6, 9, { handheld: 0.3 })] });
    expect(motionWarnings(pushed)).toEqual([]);
  });
  it('a transition softens a still-to-still cut, but not one too long for its shot', () => {
    const s = scene({ camera: [still('a', 0, 4.5), still('b', 4.5, 9, { transition: { type: 'dip', duration: 0.6 } })] });
    expect(motionWarnings(s).some((x) => /slide change/.test(x.message))).toBe(false);
    const long = scene({ camera: [still('a', 0, 8.5, { push: 0.1 }), still('b', 8.5, 9, { push: 0.1, transition: { type: 'crossfade', duration: 1 } })] });
    expect(motionWarnings(long).map((x) => x.path)).toContain('camera[1].transition.duration');
  });
  it('flags pop-ins, but not a swap between two copies', () => {
    const pop = scene({ objects: [{ id: 'a', asset: 'lib:box-01', transform: T, motion: [{ type: 'fade', from: 0, to: 1, start: 2, end: 2.03 }] }] });
    expect(motionWarnings(pop)[0].message).toMatch(/"a" pops in/);
    const swap = scene({
      objects: [
        { id: 'a', asset: 'lib:box-01', transform: T, motion: [{ type: 'fade', from: 1, to: 0, start: 2, end: 2.03 }] },
        { id: 'b', asset: 'lib:box-01', transform: T, motion: [{ type: 'fade', from: 0, to: 1, start: 2, end: 2.03 }] },
      ],
    });
    expect(motionWarnings(swap)).toEqual([]);
  });
  it('flags a move that stops dead, not one that lands on a cut', () => {
    const move = (to: number) =>
      scene({
        objects: [{ id: 'a', asset: 'lib:box-01', transform: T, motion: [{ type: 'path', points: [[0, 0, 0], [1, 0, 0]], from: 1, to, ease: 'linear' }] }],
        camera: [still('a', 0, 4.5, { push: 0.1 }), still('b', 4.5, 9, { push: 0.1 })],
      });
    expect(motionWarnings(move(3))[0].message).toMatch(/stops dead/);
    expect(motionWarnings(move(4.5))).toEqual([]);
  });
  it('groups overlays that start on cuts into one warning', () => {
    const s = scene({
      camera: [still('a', 0, 3, { push: 0.1 }), still('b', 3, 6, { push: 0.1 }), still('c', 6, 9, { push: 0.1 })],
      overlays: [
        { type: 'text', text: 'one', anchor: { screen: [0.5, 0.3] }, start: 3, end: 4 },
        { type: 'text', text: 'two', anchor: { screen: [0.5, 0.3] }, start: 6, end: 7 },
      ],
    });
    const w = motionWarnings(s).filter((x) => /on a cut/.test(x.message));
    expect(w).toHaveLength(1);
    expect(w[0].path).toBe('overlays');
  });
});

describe('evaluateScene: push and transitions', () => {
  it('a static push drifts steadily towards the target', () => {
    const s = scene({ camera: [still('a', 0, 9, { push: 0.2 })] });
    expect(evaluateScene(s, 0).camera.position[2]).toBeCloseTo(5, 6);
    expect(evaluateScene(s, 4.5).camera.position[2]).toBeCloseTo(4.5, 6);
    expect(evaluateScene(s, 9).camera.position[2]).toBeCloseTo(4, 6);
  });
  it('crossfade mixes from the old shot into the new one after the cut', () => {
    const s = scene({
      camera: [still('a', 0, 4), { ...still('b', 4, 9), position: [3, 0, 5], transition: { type: 'crossfade', duration: 0.5 } }],
    });
    expect(evaluateScene(s, 3.9).transition).toBeUndefined();
    const mid = evaluateScene(s, 4.25).transition;
    expect(mid?.type).toBe('crossfade');
    if (mid?.type === 'crossfade') {
      expect(mid.mix).toBeCloseTo(0.5, 6);
      expect(mid.other.shot).toBe('a');
    }
    expect(evaluateScene(s, 4.6).transition).toBeUndefined();
  });
  it('dip is darkest at the cut and spans both sides', () => {
    const s = scene({ camera: [still('a', 0, 4), still('b', 4, 9, { transition: { type: 'dip', duration: 0.6, color: '#ffffff' } })] });
    const at = evaluateScene(s, 4).transition;
    expect(at).toEqual({ type: 'dip', amount: 1, color: '#ffffff' });
    const before = evaluateScene(s, 3.85).transition;
    expect(before?.type === 'dip' && before.amount).toBeGreaterThan(0);
    expect(before?.type === 'dip' && before.amount).toBeLessThan(1);
    expect(evaluateScene(s, 3.5).transition).toBeUndefined();
  });
  it('whip turns the aim away and blurs around the cut', () => {
    const s = scene({ camera: [still('a', 0, 4), still('b', 4, 9, { transition: { type: 'whip', duration: 0.4 } })] });
    const f = evaluateScene(s, 3.95);
    expect(f.transition?.type).toBe('whip');
    expect(Math.abs(f.camera.target[0])).toBeGreaterThan(0.1);
    expect(evaluateScene(s, 2).camera.target[0]).toBeCloseTo(0, 6);
  });
  it('validate rejects a transition on the first shot', async () => {
    const ws = await setupWorkspace('craft-first');
    try {
      const s = basicScene();
      s.camera[0].transition = { type: 'crossfade', duration: 0.4 };
      const r = await validateScene(await makeProject(s));
      expect(r.errors.map((e) => e.path)).toContain('camera[0].transition');
    } finally {
      await ws.cleanup();
    }
  });
});

describe('model checks', () => {
  const stats = (height_m: number, triangles = 5000, width_m = height_m, depth_m = height_m) => ({ height_m, width_m, depth_m, triangles });
  it('sizeWarning flags a giant or tiny known thing, by whole words', () => {
    expect(sizeWarning('Rubber duck', [], stats(4))).toMatch(/giant/);
    expect(sizeWarning('Person', ['human'], stats(0.2))).toMatch(/tiny/);
    expect(sizeWarning('Duck', [], stats(0.3))).toBeNull();
    expect(sizeWarning('Scatter rocks', ['cathedral'], stats(40))).toBeNull(); // "cat" inside other words does not match
    expect(sizeWarning('Thing', [], stats(40))).toBeNull();
  });
  it('flatCardWarning flags a picture on a plane, not a thin real model', () => {
    expect(flatCardWarning('galaxy photo', stats(10, 2, 10, 0))).toMatch(/flat card/);
    expect(flatCardWarning('sheet of paper', stats(0.3, 800, 0.2, 0.001))).toBeNull();
    expect(flatCardWarning('box', stats(1, 12))).toBeNull();
  });

  describe('assetWarnings', () => {
    let ws: Awaited<ReturnType<typeof setupWorkspace>>;
    beforeEach(async () => {
      ws = await setupWorkspace('craft-assets');
    });
    afterEach(async () => {
      await ws.cleanup();
    });
    async function setMeta(id: string, patch: Record<string, unknown>) {
      const file = path.join(ws.home, 'library', id, 'meta.json');
      await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), ...patch }));
    }

    it('reads material counts from the model', async () => {
      const info = await glbInfo(path.join(ws.home, 'library', 'box-01', 'model.glb'));
      expect(info.materials.count).toBeGreaterThanOrEqual(1);
      expect(info.materials.textured).toBe(0);
    });
    it('warns when the hero of a shot is a very plain model', async () => {
      await setMeta('box-01', { stats: { height_m: 1, width_m: 1, depth_m: 1, triangles: 12 } });
      const s = scene({ camera: [still('s1', 0, 9, { lookAt: 'a', push: 0.1 })] });
      const w = await assetWarnings(s);
      expect(w[0]?.message).toMatch(/"a" is the main subject of shot s1/);
    });
    it('skips models without stats', async () => {
      const s = scene({ camera: [still('s1', 0, 9, { lookAt: 'a', push: 0.1 })] });
      expect(await assetWarnings(s)).toEqual([]);
    });
    it('warns when photoreal scans and low-poly models share a video', async () => {
      await setMeta('box-01', { source: 'polyhaven' });
      await setMeta('sphere-01', { source: 'polypizza' });
      const s = scene({
        objects: [
          { id: 'a', asset: 'lib:box-01', transform: T },
          { id: 'b', asset: 'lib:sphere-01', transform: { position: [5, 0, 0] } },
        ],
      });
      const w = await assetWarnings(s);
      expect(w.find((x) => x.path === 'objects')?.message).toMatch(/mixes photoreal models.*low-poly/);
    });
  });
});
