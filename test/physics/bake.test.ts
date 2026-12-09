import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { SceneSchema, type Scene } from '../../src/scene/schema.ts';
import { bakePhysics, type PhysicsBake } from '../../src/physics/bake.ts';
import { ensurePhysics } from '../../src/physics/store.ts';
import { evaluateScene } from '../../src/runtime/evaluate.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { projectDir } from '../../src/config.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';

const BOX = { w: 0.3, h: 0.3, d: 0.3 };

function scene(objects: unknown[], physics: unknown, duration = 3): Scene {
  return SceneSchema.parse({
    version: 1,
    format: { width: 1080, height: 1920, fps: 30, duration },
    objects,
    camera: [{ shot: 's1', from: 0, to: duration, type: 'static', position: [0, 1, 5], lookAt: [0, 0, 0] }],
    physics,
  });
}
const box = (id: string, position: number[], extra: Record<string, unknown> = {}) => ({
  id,
  asset: 'lib:box-01',
  transform: { position },
  ...extra,
});
const yAt = (b: PhysicsBake, id: string, frame: number) => b.tracks[id].p[frame * 3 + 1];

describe('physics bake (Rapier, fixed 1/fps step)', () => {
  it('a dropped box lands and rests on the ground', async () => {
    const s = scene([box('a', [0, 2, 0])], { bodies: [{ object: 'a', type: 'dynamic' }] });
    const b = await bakePhysics(s, { a: BOX });
    expect(b.frames).toBe(91);
    expect(yAt(b, 'a', 0)).toBeCloseTo(2, 6);
    expect(yAt(b, 'a', 60)).toBeCloseTo(0, 1);
    expect(Math.abs(yAt(b, 'a', 90))).toBeLessThan(0.02);
    expect(b.fellOut).toEqual([]);
  });

  it('is deterministic', async () => {
    const s = scene([box('a', [0, 2, 0], { transform: { position: [0, 2, 0], rotation: [20, 30, 10] } })], {
      bodies: [{ object: 'a', type: 'dynamic', angularVelocity: [1, 2, 0] }],
    });
    const one = JSON.stringify(await bakePhysics(s, { a: BOX }));
    const two = JSON.stringify(await bakePhysics(s, { a: BOX }));
    expect(one).toBe(two);
  });

  it('restitution makes it bounce, and the first impact is recorded at the free-fall time with its speed', async () => {
    const s = scene([box('a', [0, 2, 0])], { bodies: [{ object: 'a', type: 'dynamic', restitution: 0.8 }], ground: { y: 0, restitution: 0.8 } });
    const b = await bakePhysics(s, { a: BOX });
    const ys = Array.from({ length: b.frames }, (_, i) => yAt(b, 'a', i));
    const firstLow = ys.findIndex((y) => y < 0.05);
    expect(Math.max(...ys.slice(firstLow))).toBeGreaterThan(0.4);
    const first = b.contacts[0];
    expect(first.a === 'a' || first.b === 'a').toBe(true);
    expect(first.t).toBeGreaterThan(0.6);
    expect(first.t).toBeLessThan(0.7);
    expect(first.speed).toBeGreaterThan(5); // ~6.3 m/s after 2 m of free fall
    expect(b.contacts.length).toBeGreaterThan(1);
    expect(b.contacts.length).toBeLessThan(15); // impacts, not one event per step of resting contact
  });

  it('a resting stack makes no impact contacts once it has settled (its weight is not an impact)', async () => {
    const ids = ['s0', 's1', 's2', 's3', 's4'];
    const s = scene(
      ids.map((id, i) => box(id, [0, 0.302 * i, 0])),
      { bodies: ids.map((id) => ({ object: id, type: 'dynamic', restitution: 0 })) },
    );
    const b = await bakePhysics(s, Object.fromEntries(ids.map((id) => [id, BOX])));
    expect(b.contacts.filter((c) => c.t > 0.5)).toEqual([]);
    // A heavy box resting on a small one: no stream of cues either.
    const heavy = scene([box('small', [0, 0, 0]), box('big', [0, 0.202, 0])], {
      bodies: [{ object: 'small', type: 'dynamic' }, { object: 'big', type: 'dynamic', mass: 40 }],
    });
    const h = await bakePhysics(heavy, { small: { w: 0.2, h: 0.2, d: 0.2 }, big: { w: 0.5, h: 0.5, d: 0.5 } });
    expect(h.contacts.filter((c) => c.t > 0.5)).toEqual([]);
  });

  it('a kinematic body with a path pushes a dynamic one', async () => {
    const s = scene(
      [
        box('pusher', [-1, 0, 0], { motion: [{ type: 'path', points: [[0, 0, 0], [1.5, 0, 0]], from: 0.5, to: 2.5, ease: 'linear' }] }),
        box('crate', [0, 0, 0]),
      ],
      { bodies: [{ object: 'pusher', type: 'kinematic' }, { object: 'crate', type: 'dynamic', friction: 0.3 }] },
    );
    const b = await bakePhysics(s, { pusher: BOX, crate: BOX });
    expect(b.tracks.crate.p[90 * 3]).toBeGreaterThan(0.1);
    expect(b.tracks.pusher).toBeUndefined();
  });

  it('a body that falls out of the world is reported and its track stays finite', async () => {
    const s = scene([box('a', [0, 1, 0])], { bodies: [{ object: 'a', type: 'dynamic' }], ground: null, killY: -5 });
    const b = await bakePhysics(s, { a: BOX });
    expect(b.fellOut).toHaveLength(1);
    expect(b.fellOut[0].object).toBe('a');
    expect(b.fellOut[0].t).toBeGreaterThan(0.9);
    expect(b.tracks.a.p.every(Number.isFinite)).toBe(true);
    expect(yAt(b, 'a', 90)).toBeGreaterThan(-6);
  });

  it('start freezes a body until its time, impulses push it at theirs', async () => {
    const s = scene([box('a', [0, 1, 0]), box('b', [2, 0, 0])], {
      bodies: [
        { object: 'a', type: 'dynamic', start: 1 },
        { object: 'b', type: 'dynamic', impulses: [{ at: 1.5, impulse: [0, 0, -15] }] },
      ],
    });
    const b = await bakePhysics(s, { a: BOX, b: BOX });
    expect(yAt(b, 'a', 29)).toBeCloseTo(1, 6);
    expect(yAt(b, 'a', 60)).toBeLessThan(0.5);
    expect(b.tracks.b.p[44 * 3 + 2]).toBeCloseTo(0, 3);
    expect(b.tracks.b.p[90 * 3 + 2]).toBeLessThan(-0.1);
  });

  it('evaluateScene plays the baked track (interpolating between frames)', async () => {
    const s = scene([box('a', [0, 2, 0])], { bodies: [{ object: 'a', type: 'dynamic' }] });
    const b = await bakePhysics(s, { a: BOX });
    expect(evaluateScene(s, 10 / 30, { physics: b }).objects.a.position[1]).toBeCloseTo(yAt(b, 'a', 10), 9);
    const mid = evaluateScene(s, 10.5 / 30, { physics: b }).objects.a.position[1];
    expect(mid).toBeCloseTo((yAt(b, 'a', 10) + yAt(b, 'a', 11)) / 2, 6);
  });
});

describe('physics in validation and storage', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('physics');
  });
  afterEach(async () => {
    await ws.cleanup();
  });

  const withPhysics = (mutate: (s: any) => void) => {
    const s = basicScene();
    s.objects[0].motion = [];
    s.objects[0].transform.position = [0, 2, 0];
    s.physics = { bodies: [{ object: 'box', type: 'dynamic', collider: 'box', size: [1, 1, 1] }] };
    mutate(s);
    return s;
  };

  it('validate_scene bakes physics.json and returns a summary', async () => {
    const id = await makeProject(withPhysics(() => {}));
    const r = await validateScene(id);
    expect(r.ok).toBe(true);
    expect(r.physics).toMatchObject({ bodies: 1, fellOut: [] });
    expect(r.physics!.contacts).toBeGreaterThan(0);
    // The first impacts, with times and speeds, so the model can cut or place a squash on them.
    expect(r.physics!.impacts[0]).toMatchObject({ a: expect.any(String), b: expect.any(String) });
    expect(r.physics!.impacts[0].t).toBeGreaterThan(0);
    expect(r.physics!.impacts.length).toBeLessThanOrEqual(12);
    const stored = JSON.parse(await readFile(path.join(projectDir(id), 'physics.json'), 'utf8'));
    expect(stored.tracks.box.p.length).toBe(61 * 3);
  });

  it('a path motion and a dynamic body on the same object is an error', async () => {
    const r = await validateScene(
      await makeProject(withPhysics((s) => (s.objects[0].motion = [{ type: 'path', points: [[0, 0, 0], [1, 0, 0]], from: 0, to: 1 }]))),
    );
    expect(r.ok).toBe(false);
    expect(r.errors.find((e) => e.path === 'physics.bodies[0].object')?.message).toMatch(/path.*physics|physics.*path/i);
  });

  it('an auto collider needs measured asset stats', async () => {
    const r = await validateScene(await makeProject(withPhysics((s) => (s.physics.bodies[0] = { object: 'box', type: 'dynamic' }))));
    expect(r.ok).toBe(false);
    expect(r.errors.find((e) => e.path === 'physics.bodies[0].collider')?.message).toMatch(/size/);
  });

  it('unknown and duplicate body objects are errors', async () => {
    const r = await validateScene(
      await makeProject(
        withPhysics((s) => s.physics.bodies.push({ object: 'nope', type: 'dynamic', collider: 'sphere', size: 1 }, { object: 'box', type: 'fixed', collider: 'box', size: 1 })),
      ),
    );
    expect(r.errors.map((e) => e.path)).toEqual(expect.arrayContaining(['physics.bodies[1].object', 'physics.bodies[2].object']));
  });

  it('ensurePhysics reuses physics.json while the scene is unchanged', async () => {
    const id = await makeProject(withPhysics(() => {}));
    await validateScene(id);
    const file = path.join(projectDir(id), 'physics.json');
    const before = await readFile(file, 'utf8');
    const { loadScene } = await import('../../src/scene/validate.ts');
    const bake = await ensurePhysics(id, await loadScene(id));
    expect(JSON.stringify(bake)).toBe(before.trim());
  });
});
