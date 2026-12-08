import { describe, expect, it } from 'vitest';
import { SceneSchema, type Scene } from '../../src/scene/schema.ts';
import { evaluateScene } from '../../src/runtime/evaluate.ts';
import { ease } from '../../src/runtime/ease.ts';

const EPS = 6; // toBeCloseTo digits → 1e-6

function scene(partial: Record<string, unknown>): Scene {
  return SceneSchema.parse({
    version: 1,
    format: { width: 1080, height: 1920, fps: 30, duration: 10 },
    objects: [],
    camera: [{ shot: 's1', from: 0, to: 10, type: 'static', position: [0, 0, 5], lookAt: [0, 0, 0] }],
    ...partial,
  });
}

function obj(motion: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'a', asset: 'lib:box-01', transform: { position: [0, 0, 0] }, motion, ...extra };
}

function close(actual: number[], expected: number[]) {
  expect(actual.length).toBe(expected.length);
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], EPS));
}

describe('ease', () => {
  it('maps 0→0 and 1→1 for every curve, linear is identity', () => {
    for (const e of ['linear', 'in', 'out', 'inOut'] as const) {
      expect(ease(e, 0)).toBeCloseTo(0, EPS);
      expect(ease(e, 1)).toBeCloseTo(1, EPS);
    }
    expect(ease('linear', 0.3)).toBeCloseTo(0.3, EPS);
    expect(ease('inOut', 0.5)).toBeCloseTo(0.5, EPS);
  });
});

describe('evaluateScene: object motion', () => {
  const s = scene({ objects: [obj([{ type: 'path', points: [[0, 0, 0], [2, 0, 0]], from: 0, to: 2, ease: 'linear' }])] });

  it('path: linear interpolation at the midpoint', () => {
    close(evaluateScene(s, 1).objects.a.position, [1, 0, 0]);
  });
  it('path: clamps before the start and after the end', () => {
    close(evaluateScene(s, -1).objects.a.position, [0, 0, 0]);
    close(evaluateScene(s, 5).objects.a.position, [2, 0, 0]);
  });
  it('path: points are offsets from transform.position', () => {
    const moved = scene({
      objects: [obj([{ type: 'path', points: [[0, 0, 0], [2, 0, 0]], from: 0, to: 2 }], { transform: { position: [1, 2, 3] } })],
    });
    close(evaluateScene(moved, 2).objects.a.position, [3, 2, 3]);
  });
  it('path with >2 points follows the curve through every point, by arc length', () => {
    const curve = scene({
      objects: [obj([{ type: 'path', points: [[0, 0, 0], [1, 0, -1], [2, 0, 0]], from: 0, to: 2, ease: 'linear' }])],
    });
    close(evaluateScene(curve, 0).objects.a.position, [0, 0, 0]);
    close(evaluateScene(curve, 2).objects.a.position, [2, 0, 0]);
    // Symmetric path: half the arc length lands on the middle control point.
    close(evaluateScene(curve, 1).objects.a.position, [1, 0, -1]);
  });

  it('bob: amplitude 0.1, period 2 → +0.1 at t=0.5', () => {
    const b = scene({ objects: [obj([{ type: 'bob', amplitude: 0.1, period: 2 }], { transform: { position: [0, 1, 0] } })] });
    close(evaluateScene(b, 0.5).objects.a.position, [0, 1.1, 0]);
  });

  it('fade 1→0 over 0..1 → opacity 0.75 at t=0.25', () => {
    const f = scene({ objects: [obj([{ type: 'fade', from: 1, to: 0, start: 0, end: 1 }])] });
    expect(evaluateScene(f, 0.25).objects.a.opacity).toBeCloseTo(0.75, EPS);
    expect(evaluateScene(f, 3).objects.a.opacity).toBeCloseTo(0, EPS);
  });

  it('scale motion multiplies the base scale', () => {
    const sc = scene({
      objects: [obj([{ type: 'scale', from: 1, to: 3, start: 0, end: 2, ease: 'linear' }], { transform: { position: [0, 0, 0], scale: 2 } })],
    });
    close(evaluateScene(sc, 1).objects.a.scale, [4, 4, 4]);
  });

  it('motions stack: path and bob both apply', () => {
    const st = scene({
      objects: [
        obj([
          { type: 'path', points: [[0, 0, 0], [2, 0, 0]], from: 0, to: 2, ease: 'linear' },
          { type: 'bob', amplitude: 0.1, period: 2 },
        ]),
      ],
    });
    close(evaluateScene(st, 0.5).objects.a.position, [0.5, 0.1, 0]);
  });

  it('motions stack regardless of order: bob listed before path still applies', () => {
    const st = scene({
      objects: [
        obj([
          { type: 'bob', amplitude: 0.1, period: 2 },
          { type: 'path', points: [[0, 0, 0], [2, 0, 0]], from: 0, to: 2, ease: 'linear' },
        ]),
      ],
    });
    close(evaluateScene(st, 0.5).objects.a.position, [0.5, 0.1, 0]);
  });

  it('rotate: spins about the axis at speed rad/s', () => {
    const r = scene({ objects: [obj([{ type: 'rotate', axis: 'y', speed: Math.PI / 2 }])] });
    const q = evaluateScene(r, 1).objects.a.quaternion; // 90° about Y
    close(q, [0, Math.SQRT1_2, 0, Math.SQRT1_2]);
  });

  it('base rotation is Euler degrees', () => {
    const r = scene({ objects: [obj([], { transform: { position: [0, 0, 0], rotation: [0, 90, 0] } })] });
    close(evaluateScene(r, 0).objects.a.quaternion, [0, Math.SQRT1_2, 0, Math.SQRT1_2]);
  });

  it('lookAt: turns the object so its -Z forward faces the target', () => {
    const l = scene({
      objects: [
        obj([{ type: 'lookAt', target: 'b' }]),
        { id: 'b', asset: 'lib:box-01', transform: { position: [5, 0, 0] } },
      ],
    });
    // -Z rotated by the quaternion must point along +X.
    const [x, y, z, w] = evaluateScene(l, 0).objects.a.quaternion;
    const fwd = rotate([0, 0, -1], [x, y, z, w]);
    close(fwd, [1, 0, 0]);
  });

  it('animation.loop: clip of 1.5 s at t=2 → clipTime 0.5', () => {
    const a = scene({ objects: [obj([], { animation: { clip: 'swim', loop: true } })] });
    expect(evaluateScene(a, 2, { clipDurations: { a: 1.5 } }).objects.a.clipTime).toBeCloseTo(0.5, EPS);
  });
  it('animation without loop holds the last frame', () => {
    const a = scene({ objects: [obj([], { animation: { clip: 'swim', loop: false } })] });
    expect(evaluateScene(a, 2, { clipDurations: { a: 1.5 } }).objects.a.clipTime).toBeCloseTo(1.5, EPS);
  });
});

describe('evaluateScene: camera', () => {
  it('orbit: distance 2 around the origin, speed 0 → 2 m away, fov passes through', () => {
    const s = scene({
      objects: [{ id: 'a', asset: 'lib:box-01', transform: { position: [0, 0, 0] } }],
      camera: [{ shot: 'o', from: 0, to: 10, type: 'orbit', target: 'a', distance: 2, fov: 35, speed: 0 }],
    });
    const cam = evaluateScene(s, 3).camera;
    expect(Math.hypot(...cam.position)).toBeCloseTo(2, EPS);
    close(cam.target, [0, 0, 0]);
    expect(cam.fov).toBe(35);
    expect(cam.shot).toBe('o');
  });

  it('orbit: speed moves the camera around the target', () => {
    const s = scene({
      camera: [{ shot: 'o', from: 0, to: 10, type: 'orbit', target: [0, 0, 0], distance: 2, fov: 35, speed: Math.PI / 2 }],
    });
    close(evaluateScene(s, 0).camera.position, [0, 0, 2]);
    close(evaluateScene(s, 1).camera.position, [2, 0, 0]);
  });

  it('focus offsets shift where the camera aims at an object', () => {
    const s = scene({
      objects: [{ id: 'a', asset: 'lib:box-01', transform: { position: [0, 0, 0] } }],
      camera: [{ shot: 's', from: 0, to: 10, type: 'static', position: [0, 0, 5], lookAt: 'a' }],
    });
    close(evaluateScene(s, 0, { focusOffsets: { a: [0, 0.5, 0] } }).camera.target, [0, 0.5, 0]);
  });

  it('dolly: eases from fromPos to toPos over the shot', () => {
    const s = scene({
      camera: [{ shot: 'd', from: 0, to: 10, type: 'dolly', fromPos: [0, 0, 10], toPos: [0, 0, 2], lookAt: [0, 0, 0], ease: 'linear' }],
    });
    close(evaluateScene(s, 5).camera.position, [0, 0, 6]);
  });

  it('follow: keeps the offset from the moving target', () => {
    const s = scene({
      objects: [obj([{ type: 'path', points: [[0, 0, 0], [4, 0, 0]], from: 0, to: 4, ease: 'linear' }])],
      camera: [{ shot: 'f', from: 0, to: 10, type: 'follow', target: 'a', offset: [0, 1, 3] }],
    });
    close(evaluateScene(s, 2).camera.position, [2, 1, 3]);
    close(evaluateScene(s, 2).camera.target, [2, 0, 0]);
  });

  it('crane: rises from fromHeight to toHeight', () => {
    const s = scene({
      camera: [{ shot: 'c', from: 0, to: 10, type: 'crane', target: [0, 0, 0], fromHeight: 0, toHeight: 4, distance: 3, ease: 'linear' }],
    });
    close(evaluateScene(s, 5).camera.position, [0, 2, 3]);
  });

  it('shot selection: at a boundary the later shot wins', () => {
    const s = scene({
      camera: [
        { shot: 's1', from: 0, to: 4, type: 'static', position: [0, 0, 5], lookAt: [0, 0, 0] },
        { shot: 's2', from: 4, to: 10, type: 'static', position: [0, 0, 7], lookAt: [0, 0, 0] },
      ],
    });
    expect(evaluateScene(s, 3.999).camera.shot).toBe('s1');
    expect(evaluateScene(s, 4).camera.shot).toBe('s2');
    expect(evaluateScene(s, 10).camera.shot).toBe('s2');
  });
});

describe('evaluateScene: determinism', () => {
  it('same input → deep-equal output', () => {
    const s = scene({
      objects: [
        obj([
          { type: 'path', points: [[0, 0, 0], [1, 0, -1], [0, 0, -2]], from: 0, to: 8, ease: 'inOut' },
          { type: 'bob', amplitude: 0.01, period: 1.2 },
          { type: 'rotate', axis: 'y', speed: 0.3 },
        ]),
      ],
      camera: [{ shot: 'o', from: 0, to: 10, type: 'orbit', target: 'a', distance: 2.5, fov: 35, speed: 0.2, height: 1 }],
    });
    expect(evaluateScene(s, 3.7)).toEqual(evaluateScene(s, 3.7));
  });
});

/** Rotate vector v by quaternion q = [x,y,z,w]. */
function rotate(v: number[], q: number[]): number[] {
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  const ix = w * vx + y * vz - z * vy;
  const iy = w * vy + z * vx - x * vz;
  const iz = w * vz + x * vy - y * vx;
  const iw = -x * vx - y * vy - z * vz;
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}
