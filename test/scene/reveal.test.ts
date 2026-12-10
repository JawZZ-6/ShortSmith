import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateScene } from '../../src/scene/validate.ts';
import { applyStyle } from '../../src/style/apply.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import { basicScene, makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';

function kitScene(reveal: unknown[]): any {
  const s = withWorld(basicScene());
  s.objects.push({ id: 'engine', kit: { type: 'engine-4t-single' }, transform: { position: [0, 0.5, 0] }, reveal });
  return s;
}

describe('reveals in the scene', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => (ws = await setupWorkspace('reveal-schema')));
  afterAll(async () => ws.cleanup());

  it('accepts reveals on real parts of a kit machine', async () => {
    const r = await validateScene(await makeProject(kitScene([
      { type: 'cutaway', start: 0, end: 1 },
      { type: 'highlight', start: 1, end: 1.5, parts: ['piston', 'conrod'] },
    ])));
    expect(r.errors).toEqual([]);
  });

  it('refuses a misspelt part and lists the real part names', async () => {
    const r = await validateScene(await makeProject(kitScene([{ type: 'isolate', start: 0, end: 1, parts: ['pistn'] }])));
    const e = r.errors.find((x) => x.path === 'objects[2].reveal[0].parts[0]');
    expect(e?.message).toMatch(/no part "pistn"/);
    expect(e?.message).toMatch(/piston/);
    expect(e?.message).toMatch(/crankshaft/);
  });

  it('refuses a reveal that starts after the video ends', async () => {
    const r = await validateScene(await makeProject(kitScene([{ type: 'ghost', start: 99, end: 100 }])));
    expect(r.errors.some((x) => x.path === 'objects[2].reveal[0].start')).toBe(true);
  });

  it('takes the cut colour from the palette and the highlight colour from the style accent', () => {
    const style = StyleSchema.parse({ palette: { cut: '#aa0000' }, graphics: { accent: '#00aa00' } });
    const { scene } = applyStyle(kitScene([
      { type: 'cutaway', start: 0, end: 1 },
      { type: 'highlight', start: 0, end: 1, parts: ['piston'] },
      { type: 'highlight', start: 0, end: 1, parts: ['piston'], color: '#0000ff' },
    ]), style) as { scene: any };
    const rv = scene.objects[2].reveal;
    expect(rv[0].capColor).toBe('#aa0000');
    expect(rv[1].color).toBe('#00aa00');
    expect(rv[2].color).toBe('#0000ff');
  });
});
