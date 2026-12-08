import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { SceneSchema, type Scene } from '../../src/scene/schema.ts';
import { evaluateScene } from '../../src/runtime/evaluate.ts';
import { ease, shaped } from '../../src/runtime/ease.ts';

function scene(objects: unknown[]): Scene {
  return SceneSchema.parse({
    version: 1,
    format: { width: 1080, height: 1920, fps: 30, duration: 10 },
    objects,
    camera: [{ shot: 's1', from: 0, to: 10, type: 'static', position: [0, 0, 5], lookAt: [0, 0, 0] }],
  });
}
const obj = (motion: unknown[]) => ({ id: 'a', asset: 'lib:box-01', transform: { position: [0, 0, 0] }, motion });
const angleOf = (q: number[]) => 2 * Math.acos(Math.min(1, Math.abs(q[3])));

describe('animation principles: eases', () => {
  const ALL = ['linear', 'in', 'out', 'inOut', 'backIn', 'backOut', 'backInOut', 'elasticOut', 'bounceOut', 'spring'] as const;
  it('every ease starts at 0 and ends at 1', () => {
    for (const e of ALL) {
      expect(ease(e, 0), e).toBeCloseTo(0, 6);
      expect(ease(e, 1), e).toBeCloseTo(1, 2);
    }
  });
  it('back and spring overshoot; backIn pulls back first', () => {
    expect(ease('backOut', 0.5)).toBeGreaterThan(1);
    expect(ease('backIn', 0.2)).toBeLessThan(0);
    expect(Math.max(...Array.from({ length: 100 }, (_, i) => ease('spring', i / 100)))).toBeGreaterThan(1.05);
    expect(Math.max(...Array.from({ length: 100 }, (_, i) => ease('elasticOut', i / 100)))).toBeGreaterThan(1);
  });
  it('bounceOut never passes 1', () => {
    for (let i = 0; i <= 100; i++) expect(ease('bounceOut', i / 100)).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe('animation principles: shaped progress', () => {
  it('anticipation pulls back below 0 early; overshoot passes 1 late and settles at 1', () => {
    expect(shaped('inOut', 0.1, { anticipation: 0.2 })).toBeLessThan(0);
    expect(shaped('inOut', 0.85, { overshoot: 0.2 })).toBeGreaterThan(1);
    expect(shaped('inOut', 1, { overshoot: 0.2 })).toBeCloseTo(1, 3);
    expect(shaped('inOut', 0, { anticipation: 0.2 })).toBeCloseTo(0, 6);
  });
  it('without options it is the plain ease', () => {
    for (const x of [0, 0.3, 0.7, 1]) expect(shaped('inOut', x, {})).toBeCloseTo(ease('inOut', x), 9);
  });
});

describe('animation principles: motions', () => {
  it('path anticipation moves the object backwards before it goes forwards', () => {
    const s = scene([obj([{ type: 'path', points: [[0, 0, 0], [2, 0, 0]], from: 0, to: 2, ease: 'inOut', anticipation: 0.15 }])]);
    expect(evaluateScene(s, 0.2).objects.a.position[0]).toBeLessThan(0);
    expect(evaluateScene(s, 2).objects.a.position[0]).toBeCloseTo(2, 3);
  });
  it('path overshoot passes the end and settles back', () => {
    const s = scene([obj([{ type: 'path', points: [[0, 0, 0], [1, 0, 1], [2, 0, 0]], from: 0, to: 2, ease: 'out', overshoot: 0.2 }])]);
    const xs = Array.from({ length: 41 }, (_, i) => evaluateScene(s, (i / 40) * 2).objects.a.position[0]);
    expect(Math.max(...xs)).toBeGreaterThan(2.01);
    expect(evaluateScene(s, 2).objects.a.position[0]).toBeCloseTo(2, 2);
  });
  it('orient turns the object to face along the path (its -Z points along +X when moving +X)', () => {
    const s = scene([obj([{ type: 'path', points: [[0, 0, 0], [2, 0, 0]], from: 0, to: 2, orient: true }])]);
    const q = new Quaternion(...evaluateScene(s, 1).objects.a.quaternion);
    const fwd = new Vector3(0, 0, -1).applyQuaternion(q);
    expect(fwd.x).toBeCloseTo(1, 4);
  });
  it('followThrough rocks after the path ends and dies out', () => {
    const s = scene([obj([{ type: 'path', points: [[0, 0, 0], [2, 0, 0]], from: 0, to: 1, followThrough: 12 }])]);
    expect(angleOf(evaluateScene(s, 1.1).objects.a.quaternion)).toBeGreaterThan(0.02);
    expect(angleOf(evaluateScene(s, 3.5).objects.a.quaternion)).toBeLessThan(0.005);
    expect(angleOf(evaluateScene(s, 0.5).objects.a.quaternion)).toBeLessThan(1e-9);
  });
  it('wobble is deterministic per seed and decays', () => {
    const w = (seed: number) => scene([obj([{ type: 'wobble', amplitude: 8, frequency: 3, axis: 'all', start: 0, decay: 2, seed }])]);
    expect(evaluateScene(w(3), 0.37).objects.a.quaternion).toEqual(evaluateScene(w(3), 0.37).objects.a.quaternion);
    expect(evaluateScene(w(3), 0.37).objects.a.quaternion).not.toEqual(evaluateScene(w(4), 0.37).objects.a.quaternion);
    expect(angleOf(evaluateScene(w(3), 0.37).objects.a.quaternion)).toBeGreaterThan(0.01);
    expect(angleOf(evaluateScene(w(3), 6).objects.a.quaternion)).toBeLessThan(1e-3);
  });
  it('squash keeps volume: y shrinks, x and z grow, then it springs back', () => {
    const s = scene([obj([{ type: 'squash', at: 1, amount: 0.4, duration: 0.4 }])]);
    let peak = { y: 1, x: 1, z: 1 };
    for (let i = 0; i <= 40; i++) {
      const sc = evaluateScene(s, 1 + i / 100).objects.a.scale;
      if (sc[1] < peak.y) peak = { x: sc[0], y: sc[1], z: sc[2] };
    }
    expect(peak.y).toBeLessThan(0.75);
    expect(peak.x).toBeGreaterThan(1.1);
    expect(peak.x * peak.y * peak.z).toBeCloseTo(1, 6);
    expect(evaluateScene(s, 0.9).objects.a.scale).toEqual([1, 1, 1]);
    const after = evaluateScene(s, 2).objects.a.scale;
    after.forEach((v) => expect(v).toBeCloseTo(1, 3));
  });
  it('scale with overshoot passes its target and settles', () => {
    const s = scene([obj([{ type: 'scale', from: 0, to: 1, start: 0, end: 1, ease: 'out', overshoot: 0.25 }])]);
    const ys = Array.from({ length: 21 }, (_, i) => evaluateScene(s, i / 20).objects.a.scale[1]);
    expect(Math.max(...ys)).toBeGreaterThan(1.05);
    expect(evaluateScene(s, 1).objects.a.scale[1]).toBeCloseTo(1, 2);
  });
});
