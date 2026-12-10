import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SceneSchema } from '../../src/scene/schema.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { basicScene, makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';

function kitScene(): any {
  const s = withWorld(basicScene());
  s.objects.push({ id: 'engine', kit: { type: 'engine-4t-single' }, transform: { position: [0, 0.5, 0] } });
  s.mechanisms = [{ id: 'engine', object: 'engine', crank: { rpm: [{ at: 0, rpm: 30 }], realRpm: 3000 } }];
  return s;
}

describe('kit objects and mechanisms', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => (ws = await setupWorkspace('kit-schema')));
  afterAll(async () => ws.cleanup());

  it('parses a scene with a kit engine and a mechanism, and it validates', async () => {
    expect(SceneSchema.safeParse(kitScene()).success).toBe(true);
    const r = await validateScene(await makeProject(kitScene()));
    expect(r.errors).toEqual([]);
  });

  it('refuses a negative rpm', () => {
    const s = kitScene();
    s.mechanisms[0].crank.rpm = [{ at: 0, rpm: -5 }];
    const r = SceneSchema.safeParse(s);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error!.issues)).toMatch(/rpm/);
  });

  it('refuses rpm keys out of time order', () => {
    const s = kitScene();
    s.mechanisms[0].crank.rpm = [{ at: 1, rpm: 5 }, { at: 0.5, rpm: 10 }];
    expect(SceneSchema.safeParse(s).success).toBe(false);
  });

  it('refuses an unknown kit type', () => {
    const s = kitScene();
    s.objects.at(-1).kit.type = 'engine-v12';
    expect(SceneSchema.safeParse(s).success).toBe(false);
  });

  it('names a missing or non-kit mechanism object', async () => {
    const s = kitScene();
    s.mechanisms[0].object = 'nope';
    let r = await validateScene(await makeProject(s));
    expect(r.errors.map((e) => e.path)).toContain('mechanisms[0].object');
    s.mechanisms[0].object = 'box';
    r = await validateScene(await makeProject(s));
    expect(r.errors.find((e) => e.path === 'mechanisms[0].object')?.message).toMatch(/kit/);
  });

  it('names a bad kit parameter by its path', async () => {
    const s = kitScene();
    s.objects.at(-1).kit.params = { boreMm: 'big' };
    const r = await validateScene(await makeProject(s));
    expect(r.errors.map((e) => e.path)).toContain('objects[2].kit.params.boreMm');
  });

  it('refuses an object with both an asset and a kit', async () => {
    const s = kitScene();
    s.objects.at(-1).asset = 'lib:box-01';
    const r = await validateScene(await makeProject(s));
    expect(r.errors.find((e) => e.path === 'objects[2]')?.message).toMatch(/kit/);
  });

  it('refuses two mechanisms on one object', async () => {
    const s = kitScene();
    s.mechanisms.push({ ...s.mechanisms[0], id: 'engine2' });
    const r = await validateScene(await makeProject(s));
    expect(r.errors.map((e) => e.path)).toContain('mechanisms[1].object');
  });
});
