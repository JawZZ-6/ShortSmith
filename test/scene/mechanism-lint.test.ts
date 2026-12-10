import { describe, expect, it } from 'vitest';
import { SceneSchema } from '../../src/scene/schema.ts';
import { mechanismErrors, mechanismWarnings } from '../../src/scene/mechanism-lint.ts';
import { engineScene } from '../helpers/kit.ts';

const parse = (extra: Record<string, unknown> = {}, params?: Record<string, unknown>) => {
  const s = engineScene(extra);
  if (params) s.objects[1].kit.params = params;
  return SceneSchema.parse(s);
};

describe('mechanism checks', () => {
  it('passes the default engine', () => {
    expect(mechanismErrors(parse())).toEqual([]);
    expect(mechanismWarnings(parse())).toEqual([]);
  });

  it('fails a valve that hits the piston, with the crank angle, the time and the parts', () => {
    // High lift, high compression and an early intake opening: the intake valve is well open at TDC.
    const errs = mechanismErrors(parse({}, { liftMm: 12, compression: 13, intakeOpenBtdc: 60 }));
    const intake = errs.find((e) => e.message.startsWith('The intake valve'));
    expect(intake?.path).toBe('objects[1].kit.params');
    expect(intake?.message).toMatch(/The intake valve hits the piston at \d+° (after|before) TDC \(first at \d+\.\d\d s\)/);
    expect(intake?.message).toMatch(/lower the lift or the compression/);
  });

  it('counts the tilted valve head: its low edge hits the crown of a high-compression piston even at TDC', () => {
    // The valves lean 20°, so a 28 mm head's outer edge sits 4.8 mm below its centre.
    const errs = mechanismErrors(parse({}, { compression: 13 }));
    expect(errs.map((e) => e.message).join(' ')).toMatch(/valve hits the piston/);
  });

  it('refuses an intake that closes before BDC, an exhaust that opens after it, and a long overlap', () => {
    expect(mechanismErrors(parse({}, { intakeCloseAbdc: -30 }))[0].message).toMatch(/intake must close after BDC/);
    expect(mechanismErrors(parse({}, { exhaustOpenBbdc: -10 }))[0].message).toMatch(/exhaust must open before BDC/);
    expect(mechanismErrors(parse({}, { intakeOpenBtdc: 50, exhaustCloseAtdc: 45 }))[0].message).toMatch(/overlap/);
  });

  it('warns when a label sits on a moving part that turns too fast to follow', () => {
    const s = parse({
      mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm: [{ at: 0, rpm: 600 }] } }],
      overlays: [{ type: 'label', text: 'Piston', anchor: { object: 'engine', node: 'piston' }, start: 0.2, end: 1.5 }],
    });
    const w = mechanismWarnings(s);
    expect(w.find((x) => x.path === 'overlays[0]')?.message).toMatch(/too fast to follow/);
  });

  it('does not warn for a label on a part that stays still, or at a readable speed', () => {
    const still = parse({
      mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm: [{ at: 0, rpm: 600 }] } }],
      overlays: [{ type: 'label', text: 'Cylinder', anchor: { object: 'engine', node: 'cylinder' }, start: 0.2, end: 1.5 }],
    });
    expect(mechanismWarnings(still)).toEqual([]);
    const slow = parse({
      mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm: [{ at: 0, rpm: 600 }, { at: 1, rpm: 60 }] } }],
      overlays: [{ type: 'label', text: 'Piston', anchor: { object: 'engine', node: 'piston' }, start: 1.2, end: 1.8 }],
    });
    expect(mechanismWarnings(slow)).toEqual([]);
  });

  it('warns about a slowed stretch even when the engine speeds up to real speed later (the recipe)', () => {
    const rpm = [{ at: 0, rpm: 15 }, { at: 1.2, rpm: 15 }, { at: 1.8, rpm: 1500 }];
    const quiet = parse({ mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm, realRpm: 1500 } }] });
    expect(mechanismWarnings(quiet).find((x) => x.path === 'mechanisms[0].crank.realRpm')?.message).toMatch(/1\/100 speed/);
    const said = parse({
      mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm, realRpm: 1500 } }],
      overlays: [{ type: 'text', text: '1/100 speed', anchor: { screen: [0.5, 0.1] }, start: 0, end: 1.2 }],
    });
    expect(mechanismWarnings(said)).toEqual([]);
    const late = parse({
      mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm, realRpm: 1500 } }],
      overlays: [{ type: 'text', text: 'real speed', anchor: { screen: [0.5, 0.1] }, start: 1.85, end: 2 }],
    });
    expect(mechanismWarnings(late).some((x) => x.path === 'mechanisms[0].crank.realRpm')).toBe(true);
  });

  it('warns when the engine runs far slower than real with nothing on screen saying so', () => {
    const quiet = parse({ mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm: [{ at: 0, rpm: 30 }], realRpm: 3000 } }] });
    expect(mechanismWarnings(quiet).find((x) => x.path === 'mechanisms[0].crank.realRpm')?.message).toMatch(/1\/100 speed/);
    const said = parse({
      mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm: [{ at: 0, rpm: 30 }], realRpm: 3000 } }],
      overlays: [{ type: 'text', text: '1/100 speed', anchor: { screen: [0.5, 0.1] }, start: 0, end: 2 }],
    });
    expect(mechanismWarnings(said)).toEqual([]);
  });
});
