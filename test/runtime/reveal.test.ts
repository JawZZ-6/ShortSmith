import { describe, expect, it } from 'vitest';
import { revealAmount } from '../../src/runtime/reveal.ts';
import { RevealSchema } from '../../src/scene/schema.ts';

const r = (x: unknown) => RevealSchema.parse(x);

describe('revealAmount', () => {
  const cut = r({ type: 'cutaway', start: 1, end: 2, out: { start: 4, end: 5 } });

  it('is 0 before start', () => {
    expect(revealAmount(cut, 0)).toBe(0);
    expect(revealAmount(cut, 1)).toBe(0);
  });

  it('is 1 between end and out.start', () => {
    expect(revealAmount(cut, 2)).toBe(1);
    expect(revealAmount(cut, 3)).toBe(1);
    expect(revealAmount(cut, 4)).toBe(1);
  });

  it('is 0 after out.end', () => {
    expect(revealAmount(cut, 5)).toBe(0);
    expect(revealAmount(cut, 9)).toBe(0);
  });

  it('eases in and out (inOut by default: half way at the middle, slower near the ends)', () => {
    expect(revealAmount(cut, 1.5)).toBeCloseTo(0.5, 6);
    expect(revealAmount(cut, 1.1)).toBeLessThan(0.1);
    expect(revealAmount(cut, 4.5)).toBeCloseTo(0.5, 6);
    expect(revealAmount(cut, 4.9)).toBeLessThan(0.1);
  });

  it('stays at 1 to the end of the video with no out, and snaps when end equals start', () => {
    expect(revealAmount(r({ type: 'ghost', start: 0, end: 1 }), 30)).toBe(1);
    const snap = r({ type: 'ghost', start: 2, end: 2 });
    expect(revealAmount(snap, 1.99)).toBe(0);
    expect(revealAmount(snap, 2)).toBe(1);
  });

  it('fills the defaults', () => {
    expect(r({ type: 'cutaway', start: 0, end: 1 })).toMatchObject({ normal: [0, 0, 1], depth: 0, ease: 'inOut' });
    expect(r({ type: 'ghost', start: 0, end: 1 })).toMatchObject({ opacity: 0.12 });
    expect(r({ type: 'isolate', start: 0, end: 1, parts: ['piston'] })).toMatchObject({ dim: 0.75 });
    expect(r({ type: 'highlight', start: 0, end: 1, parts: ['piston'] })).toMatchObject({ pulse: false });
  });

  it('refuses a reveal that ends before it starts, an out before the end, and isolate without parts', () => {
    expect(RevealSchema.safeParse({ type: 'ghost', start: 2, end: 1 }).success).toBe(false);
    expect(RevealSchema.safeParse({ type: 'ghost', start: 0, end: 2, out: { start: 1, end: 3 } }).success).toBe(false);
    expect(RevealSchema.safeParse({ type: 'isolate', start: 0, end: 1 }).success).toBe(false);
  });
});
