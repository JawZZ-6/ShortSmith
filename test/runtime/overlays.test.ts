import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OverlaySchema } from '../../src/scene/schema.ts';
import { overlayState } from '../../src/runtime/overlays.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { basicScene, makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';

const ov = (o: Record<string, unknown>) => OverlaySchema.parse(o);

describe('overlay timing (animation principles)', () => {
  it('is hidden outside its window', () => {
    const o = ov({ type: 'text', text: 'Hi', anchor: { screen: [0.5, 0.3] }, start: 1, end: 3 });
    expect(overlayState(o, 0.9).visible).toBe(false);
    expect(overlayState(o, 3.1).visible).toBe(false);
    expect(overlayState(o, 2).visible).toBe(true);
  });
  it('pop enter overshoots, then settles at full size', () => {
    const o = ov({ type: 'text', text: 'Hi', anchor: { screen: [0.5, 0.3] }, start: 0, end: 4, enter: 'pop' });
    const scales = Array.from({ length: 30 }, (_, i) => overlayState(o, (i / 30) * 0.6).scale);
    expect(Math.max(...scales)).toBeGreaterThan(1.02);
    expect(overlayState(o, 2).scale).toBeCloseTo(1, 6);
    expect(overlayState(o, 2).alpha).toBeCloseTo(1, 6);
  });
  it('exit fade goes to transparent at the end', () => {
    const o = ov({ type: 'text', text: 'Hi', anchor: { screen: [0.5, 0.3] }, start: 0, end: 4, exit: 'fade' });
    expect(overlayState(o, 3.99).alpha).toBeLessThan(0.1);
  });
  it('type enter reveals the text a character at a time', () => {
    const o = ov({ type: 'text', text: 'Hello world', anchor: { screen: [0.5, 0.3] }, start: 0, end: 4, enter: 'type' });
    const early = overlayState(o, 0.1).text;
    expect(early.length).toBeLessThan('Hello world'.length);
    expect('Hello world'.startsWith(early)).toBe(true);
    expect(overlayState(o, 2).text).toBe('Hello world');
  });
  it('a counter counts from → to with its decimals, prefix and suffix', () => {
    const o = ov({ type: 'counter', from: 0, to: 1992, anchor: { screen: [0.5, 0.4] }, start: 1, end: 5, countEnd: 3 });
    expect(overlayState(o, 1).text).toBe('0');
    expect(overlayState(o, 3).text).toBe('1992');
    expect(overlayState(o, 4.5).text).toBe('1992');
    const mid = Number(overlayState(o, 2).text);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1992);
    const money = ov({ type: 'counter', from: 0, to: 2.5, decimals: 1, prefix: '$', suffix: 'M', anchor: { screen: [0.5, 0.4] }, start: 0, end: 2 });
    expect(overlayState(money, 2 - 1e-9).text).toBe('$2.5M');
  });
  it('arrows and circles draw on from 0 to 1', () => {
    const a = ov({ type: 'arrow', from: { screen: [0.2, 0.2] }, to: { object: 'duck' }, start: 0, end: 3 });
    expect(overlayState(a, 0).drawn).toBeCloseTo(0, 6);
    expect(overlayState(a, 1.5).drawn).toBeCloseTo(1, 6);
    const c = ov({ type: 'circle', anchor: { object: 'duck' }, start: 0, end: 3 });
    expect(overlayState(c, 0.1).drawn).toBeGreaterThan(0);
    expect(overlayState(c, 0.1).drawn).toBeLessThan(1);
  });
});

describe('overlay validation', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('overlays');
  });
  afterEach(async () => {
    await ws.cleanup();
  });
  it('accepts overlays anchored to objects and the screen', async () => {
    const s = basicScene();
    s.overlays = [
      { type: 'label', text: 'A box', anchor: { object: 'box' }, start: 0.2, end: 1.8 },
      { type: 'circle', anchor: { object: 'box', offset: [0, 0.5, 0] }, start: 0, end: 1 },
    ];
    const r = await validateScene(await makeProject(s));
    expect(r.errors).toEqual([]);
  });
  it('anchors on a part inside a model: { object, node } parses and validates', async () => {
    expect(ov({ type: 'label', text: 'Piston', anchor: { object: 'engine', node: 'piston' }, start: 0, end: 1 })).toMatchObject({ anchor: { object: 'engine', node: 'piston' } });
    const s = withWorld(basicScene());
    s.objects.push({ id: 'engine', kit: { type: 'engine-4t-single' }, transform: { position: [0, 0.5, 0] } });
    s.overlays = [{ type: 'label', text: 'Piston', anchor: { object: 'engine', node: 'piston', offset: [0, 0.01, 0] }, start: 0, end: 1 }];
    expect((await validateScene(await makeProject(s))).errors).toEqual([]);
  });
  it('refuses a misspelt part in an anchor and lists the part names', async () => {
    const s = withWorld(basicScene());
    s.objects.push({ id: 'engine', kit: { type: 'engine-4t-single' }, transform: { position: [0, 0.5, 0] } });
    s.overlays = [{ type: 'arrow', from: { screen: [0.1, 0.1] }, to: { object: 'engine', node: 'pistn' }, start: 0, end: 1 }];
    const e = (await validateScene(await makeProject(s))).errors.find((x) => x.path === 'overlays[0].to.node');
    expect(e?.message).toMatch(/no part "pistn".*piston/);
    expect(e?.message).toMatch(/crankshaft/);
  });
  it('rejects unknown objects, labels on screen points and bad windows', async () => {
    const s = basicScene();
    s.overlays = [
      { type: 'text', text: 'x', anchor: { object: 'nope' }, start: 0, end: 1 },
      { type: 'label', text: 'x', anchor: { screen: [0.5, 0.5] }, start: 0, end: 1 },
      { type: 'text', text: 'x', anchor: { screen: [0.5, 0.5] }, start: 1.5, end: 1 },
      { type: 'text', text: 'x', anchor: { screen: [0.5, 0.5] }, start: 1, end: 9 },
    ];
    const r = await validateScene(await makeProject(s));
    expect(r.errors.map((e) => e.path)).toEqual(
      expect.arrayContaining(['overlays[0].anchor.object', 'overlays[1].anchor', 'overlays[2]', 'overlays[3]']),
    );
  });
});
