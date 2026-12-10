import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SceneSchema } from '../../src/scene/schema.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import { applyStyle } from '../../src/style/apply.ts';
import { groundRule } from '../../src/scene/lights.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';

const KEY = { direction: [-0.4, -1, -0.6], color: '#fff4e0', intensity: 2.5, softness: 0.3 };

describe('lights', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => (ws = await setupWorkspace('lights')));
  afterAll(async () => ws.cleanup());

  it('parses key, rim and ground; ground can be turned off', () => {
    expect(SceneSchema.safeParse({ ...basicScene(), lights: { key: KEY, rim: { direction: [0.5, -0.3, 0.8], color: '#9fc6ff', intensity: 1 }, ground: { y: 0, shadow: 0.6 } } }).success).toBe(true);
    expect(SceneSchema.safeParse({ ...basicScene(), lights: { key: KEY, ground: null } }).success).toBe(true);
    expect(SceneSchema.safeParse({ ...basicScene(), lights: { key: { ...KEY, softness: 2 } } }).success).toBe(false);
  });

  it('the style fills lights the scene left out, and never overrides them', () => {
    const style = StyleSchema.parse({ name: 's', lights: { key: KEY } });
    expect((applyStyle(basicScene(), style).scene as { lights: unknown }).lights).toEqual({ key: KEY });
    const own = { ...basicScene(), lights: { key: { ...KEY, intensity: 1 } } };
    expect((applyStyle(own, style).scene as { lights: { key: { intensity: number } } }).lights.key.intensity).toBe(1);
  });

  it('finds the ground: a built-in ground or sweep, else the invisible shadow catcher', async () => {
    const s = SceneSchema.parse({ ...basicScene(), lights: { key: KEY } });
    expect(await groundRule(s)).toMatch(/catcher/);
    s.objects.push({ id: 'floor', custom: 'ground', transform: { position: [0, 0, 0] } } as never);
    expect(await groundRule(s)).toMatch(/built-in ground/);
  });

  it('validate_scene reports which ground rule applies', async () => {
    const s = basicScene();
    s.lights = { key: KEY };
    s.objects.push({ id: 'floor', custom: 'ground', transform: { position: [0, 0, 0] } });
    const r = await validateScene(await makeProject(s));
    expect(r.lights?.ground).toMatch(/built-in ground/);
  });
});
