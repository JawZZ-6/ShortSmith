import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SceneSchema } from '../../src/scene/schema.ts';
import { resolveEventTimes } from '../../src/scene/events.ts';
import { loadScene, validateScene } from '../../src/scene/validate.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { engineScene } from '../helpers/kit.ts';

function scene(extra: Record<string, unknown> = {}) {
  const s = engineScene({ format: { width: 540, height: 960, fps: 30, duration: 3 }, ...extra });
  s.mechanisms[0].crank.rpm = [{ at: 0, rpm: 120 }];
  s.camera[0].to = 3;
  return s;
}

describe('cues on mechanism events', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => (ws = await setupWorkspace('events')));
  afterAll(async () => ws.cleanup());

  it('puts a sound on the second spark', () => {
    const s = SceneSchema.parse(scene({ audio: { sfx: [{ sound: 'pop', atEvent: 'engine.spark#2' }] } }));
    const r = resolveEventTimes(s);
    expect(r.audio!.sfx![0].at).toBeCloseTo(1 + 350 / 720, 4);
    expect(r.audio!.sfx![0].atEvent).toBeUndefined();
  });

  it('moves an overlay to the event and keeps its length', () => {
    const s = SceneSchema.parse(scene({ overlays: [{ type: 'text', text: 'Spark!', anchor: { screen: [0.5, 0.2] }, start: 0, end: 1.2, atEvent: 'engine.spark#1' }] }));
    const o = resolveEventTimes(s).overlays![0];
    expect(o.start).toBeCloseTo(350 / 720, 4);
    expect(o.end - o.start).toBeCloseTo(1.2, 6);
  });

  it('refuses a cue with both at and atEvent', () => {
    expect(SceneSchema.safeParse(scene({ audio: { sfx: [{ sound: 'pop', at: 1, atEvent: 'engine.spark#1' }] } })).success).toBe(false);
  });

  it('says how many events there are when the index is past the last one', async () => {
    const r = await validateScene(await makeProject(scene({ audio: { sfx: [{ sound: 'pop', atEvent: 'engine.spark#9' }] } })));
    expect(r.ok).toBe(false);
    expect(r.errors.find((e) => e.path === 'audio.sfx[0].atEvent')?.message).toMatch(/3 spark events/);
  });

  it('names an unknown mechanism or event', async () => {
    const r = await validateScene(await makeProject(scene({ audio: { sfx: [{ sound: 'pop', atEvent: 'motor.spark#1' }, { sound: 'pop', atEvent: 'engine.boom#1' }] } })));
    expect(r.errors.find((e) => e.path === 'audio.sfx[0].atEvent')?.message).toMatch(/engine/);
    expect(r.errors.find((e) => e.path === 'audio.sfx[1].atEvent')?.message).toMatch(/spark/);
  });

  it('loadScene hands the renderer resolved times', async () => {
    const s = await loadScene(await makeProject(scene({ audio: { sfx: [{ sound: 'pop', atEvent: 'engine.tdc#2' }] } })));
    expect(s.audio!.sfx![0].at).toBeCloseTo(0.5, 4);
  });
});
