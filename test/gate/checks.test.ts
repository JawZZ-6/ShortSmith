import { describe, expect, it } from 'vitest';
import { frameChecks, THRESHOLDS, type Check } from '../../src/gate/checks.ts';
import type { FrameStats, ObjectStats } from '../../src/gate/types.ts';

function subject(over: Partial<ObjectStats> = {}): ObjectStats {
  return {
    id: 'carb',
    share: 0.4,
    box: [0.1, 0.2, 0.9, 0.75],
    lumMean: 0.45,
    lumP05: 0.15,
    lumP95: 0.8,
    detail: 0.2,
    triangles: 400_000,
    textured: true,
    bottomGapM: 0,
    ...over,
  };
}

function frame(over: Partial<FrameStats> = {}, subjects: ObjectStats[] = [subject()]): FrameStats {
  return {
    time: 1,
    width: 540,
    height: 960,
    subjects,
    subjectShare: subjects.reduce((a, s) => a + s.share, 0),
    background: { lumMean: 0.12 },
    captionBox: [0.1, 0.65, 0.9, 0.75],
    captionOverlap: 0,
    ...over,
  };
}

const only = (checks: Check[], name: Check['name']) => checks.filter((c) => c.name === name);
const failed = (checks: Check[]) => checks.filter((c) => !c.pass);

describe('frame checks', () => {
  it('a well-made frame passes everything, realism included', () => {
    const checks = frameChecks(frame(), { real: true, blackShare: 0.05 });
    expect(failed(checks)).toEqual([]);
    for (const n of ['fill', 'floating', 'contrast', 'captions', 'void', 'surface', 'detail'] as const) expect(only(checks, n).length, n).toBeGreaterThan(0);
  });

  it('a small subject fails fill, naming it and its share', () => {
    const [fill] = only(frameChecks(frame({}, [subject({ share: 0.05, box: [0.4, 0.4, 0.6, 0.55] })]), { real: false, blackShare: 0 }), 'fill');
    expect(fill.pass).toBe(false);
    expect(fill.object).toBe('carb');
    expect(fill.message).toMatch(/"carb" covers 5% of the frame/);
    expect(fill.message).toMatch(/closer|frame/);
  });

  it('a short subject fails fill even when wide', () => {
    const [fill] = only(frameChecks(frame({}, [subject({ share: 0.3, box: [0, 0.4, 1, 0.7] })]), { real: false, blackShare: 0 }), 'fill');
    expect(fill.pass).toBe(false);
    expect(fill.message).toMatch(/30% of the frame's height/);
  });

  it('a tall subject filling half the frame height passes fill with a little less area (a frame shot above the captions)', () => {
    const tall = subject({ share: 0.22, box: [0.2, 0.08, 0.8, 0.65] });
    expect(only(frameChecks(frame({}, [tall]), { real: false, blackShare: 0 }), 'fill')[0].pass).toBe(true);
    // The example's cutaway frame shot above lower captions: 17% of the frame, 52% of its height (half the casing cut away).
    const cutaway = subject({ share: 0.17, box: [0.25, 0.09, 0.82, 0.61] });
    expect(only(frameChecks(frame({}, [cutaway]), { real: false, blackShare: 0 }), 'fill')[0].pass).toBe(true);
    // The failed draft's frames: under 20% of the frame and about 40% of its height.
    const small = subject({ share: 0.197, box: [0.02, 0.23, 0.94, 0.62] });
    expect(only(frameChecks(frame({}, [small]), { real: false, blackShare: 0 }), 'fill')[0].pass).toBe(false);
  });

  it('a textured subject whose surfaces still read flat is told how to show its texture, not to find a textured model', () => {
    const [surf] = only(frameChecks(frame({}, [subject({ detail: 0.029, textured: true })]), { real: true, blackShare: 0 }), 'surface');
    expect(surf.pass).toBe(false);
    expect(surf.message).not.toMatch(/textured model/);
    expect(surf.message).toMatch(/closer|cutaway|side light/);
  });

  it('when the video has subjects, a frame showing none of them fails fill', () => {
    const [fill] = only(frameChecks(frame({ subjectShare: 0 }, []), { real: false, blackShare: 0, hasSubjects: true }), 'fill');
    expect(fill.pass).toBe(false);
    expect(fill.value).toBe(0);
    expect(fill.message).toMatch(/none of the video's subjects is on screen/);
  });

  it('the tall rule needs one subject standing tall, not small parts spread from top to bottom', () => {
    const top = subject({ id: 'cap', share: 0.11, box: [0.3, 0.1, 0.7, 0.3] });
    const low = subject({ id: 'base', share: 0.11, box: [0.3, 0.45, 0.7, 0.62] });
    expect(only(frameChecks(frame({}, [top, low]), { real: false, blackShare: 0 }), 'fill')[0].pass).toBe(false);
  });

  it('a frame with no subject passes fill as "no subject" and skips the subject checks', () => {
    const checks = frameChecks(frame({ subjectShare: 0 }, []), { real: true, blackShare: 0 });
    const [fill] = only(checks, 'fill');
    expect(fill.pass).toBe(true);
    expect(fill.message).toBe('no subject');
    expect(failed(checks)).toEqual([]);
    expect(only(checks, 'contrast')).toEqual([]);
    expect(only(checks, 'detail')).toEqual([]);
  });

  it('a part hanging in the air fails floating, with what to do', () => {
    const [f] = only(frameChecks(frame({}, [subject({ bottomGapM: 0.3 })]), { real: false, blackShare: 0 }), 'floating');
    expect(f.pass).toBe(false);
    expect(f.message).toBe('"carb" hangs 30 cm above what is under it: rest it on something, attach it, or give it floats with a reason');
  });

  it('held, simulated, flying or declared floating objects are never floating', () => {
    const [f] = only(frameChecks(frame({}, [subject({ bottomGapM: null })]), { real: false, blackShare: 0 }), 'floating');
    expect(f.pass).toBe(true);
    expect(only(frameChecks(frame({}, [subject({ bottomGapM: 0.015 })]), { real: false, blackShare: 0 }), 'floating')[0].pass).toBe(true);
  });

  it('white on white fails contrast', () => {
    const checks = frameChecks(frame({ background: { lumMean: 0.88 } }, [subject({ lumMean: 0.85 })]), { real: false, blackShare: 0 });
    const bad = failed(only(checks, 'contrast'));
    expect(bad.length).toBe(1);
    expect(bad[0].message).toMatch(/white on white/);
  });

  it('a flat-toned subject fails contrast', () => {
    const checks = frameChecks(frame({}, [subject({ lumP05: 0.6, lumP95: 0.7 })]), { real: false, blackShare: 0 });
    const bad = failed(only(checks, 'contrast'));
    expect(bad.length).toBe(1);
    expect(bad[0].message).toMatch(/tonal range/);
  });

  it('captions over the subject fail', () => {
    const [c] = only(frameChecks(frame({ captionOverlap: 0.4 }), { real: false, blackShare: 0 }), 'captions');
    expect(c.pass).toBe(false);
    expect(c.message).toMatch(/40% of the caption/);
    expect(only(frameChecks(frame({ captionBox: null }), { real: false, blackShare: 0 }), 'captions')[0].pass).toBe(true);
  });

  it('a mostly black frame fails void', () => {
    const [v] = only(frameChecks(frame(), { real: false, blackShare: 0.5 }), 'void');
    expect(v.pass).toBe(false);
    expect(v.message).toMatch(/50% black/);
  });

  it('realism checks only run for real videos', () => {
    const toy = frame({}, [subject({ textured: false, detail: 0, triangles: 500 })]);
    const checks = frameChecks(toy, { real: false, blackShare: 0 });
    expect(only(checks, 'surface')).toEqual([]);
    expect(only(checks, 'detail')).toEqual([]);
  });

  it('an untextured close-up hero fails detail in a real video', () => {
    const checks = frameChecks(frame({}, [subject({ textured: false })]), { real: true, blackShare: 0 });
    const [d] = only(checks, 'detail');
    expect(d.pass).toBe(false);
    expect(d.message).toMatch(/untextured close-up/);
  });

  it('a low-poly close-up hero fails detail; a far-off one does not', () => {
    const low = subject({ triangles: 2000 });
    expect(only(frameChecks(frame({}, [low]), { real: true, blackShare: 0 }), 'detail')[0].pass).toBe(false);
    const far = subject({ triangles: 2000, textured: false, share: 0.28 });
    expect(only(frameChecks(frame({}, [far]), { real: true, blackShare: 0 }), 'detail')[0].pass).toBe(true);
  });

  it('flat surfaces fail surface detail', () => {
    const [s] = only(frameChecks(frame({}, [subject({ detail: THRESHOLDS.surfaceDetail / 2 })]), { real: true, blackShare: 0 }), 'surface');
    expect(s.pass).toBe(false);
    expect(s.message).toMatch(/flat/);
  });

  it('the hero is the biggest subject unless named', () => {
    const big = subject({ id: 'engine', share: 0.35, textured: true });
    const small = subject({ id: 'ecu', share: 0.05, textured: false, box: [0.7, 0.1, 0.8, 0.2] });
    expect(only(frameChecks(frame({}, [small, big]), { real: true, blackShare: 0 }), 'detail')[0].object).toBe('engine');
    expect(only(frameChecks(frame({}, [small, big]), { real: true, blackShare: 0, heroId: 'ecu' }), 'detail')[0].object).toBe('ecu');
  });

  it('every failing check says what to change', () => {
    const awful = frame({ background: { lumMean: 0.88 }, captionOverlap: 0.5 }, [
      subject({ share: 0.05, box: [0.4, 0.4, 0.5, 0.5], lumMean: 0.86, lumP05: 0.8, lumP95: 0.9, detail: 0, triangles: 100, textured: false, bottomGapM: 0.5 }),
    ]);
    const bad = failed(frameChecks(awful, { real: true, blackShare: 0.6 }));
    expect(new Set(bad.map((c) => c.name))).toEqual(new Set(['fill', 'floating', 'contrast', 'captions', 'void', 'surface']));
    for (const c of bad) expect(c.message, c.name).toMatch(/:/);
  });
});
