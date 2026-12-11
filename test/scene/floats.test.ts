import { describe, expect, it } from 'vitest';
import { SceneSchema } from '../../src/scene/schema.ts';
import { basicScene } from '../helpers/workspace.ts';

describe('floats', () => {
  it('an object may hang in the air with a reason', () => {
    const s = basicScene();
    s.objects[0].floats = 'exploded view';
    expect(SceneSchema.parse(s).objects[0].floats).toBe('exploded view');
  });
  it('the reason cannot be empty', () => {
    const s = basicScene();
    s.objects[0].floats = '';
    const r = SceneSchema.safeParse(s);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/say why/);
  });
});
