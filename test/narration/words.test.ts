import { describe, expect, it } from 'vitest';
import { charsToWords, type CharTiming } from '../../src/narration/words.ts';
import { parseWordsFile } from '../../src/scene/schema.ts';

/** One char every 0.1 s. */
function timed(text: string, step = 0.1): CharTiming[] {
  return [...text].map((char, i) => ({ char, start: i * step, end: (i + 1) * step }));
}

describe('charsToWords', () => {
  it('groups characters into words with first-start / last-end', () => {
    const w = charsToWords(timed('Hello, world.'));
    expect(w.map((x) => x.text)).toEqual(['Hello,', 'world.']);
    expect(w[0].start).toBeCloseTo(0);
    expect(w[0].end).toBeCloseTo(0.6);
    expect(w[1].start).toBeCloseTo(0.7);
    expect(w[1].end).toBeCloseTo(1.3);
  });

  it('never makes empty words from runs of spaces or newlines', () => {
    const w = charsToWords(timed('  one   two\n\nthree \t'));
    expect(w.map((x) => x.text)).toEqual(['one', 'two', 'three']);
  });

  it('keeps numbers and symbols, drops emoji-only tokens', () => {
    const w = charsToWords(timed('It costs $5 (50%) 🦆 today'));
    expect(w.map((x) => x.text)).toEqual(['It', 'costs', '$5', '(50%)', 'today']);
  });

  it('strips emoji attached to a word and drops symbol-only tokens', () => {
    const w = charsToWords(timed('ducks🦆 swim — fast 👍🏽'));
    expect(w.map((x) => x.text)).toEqual(['ducks', 'swim', 'fast']);
  });

  it('is monotonic even when char times jitter backwards', () => {
    const chars = timed('aa bb cc');
    chars[3] = { char: 'b', start: 0.05, end: 0.1 }; // jumps back before "aa" ended
    chars[6] = { char: 'c', start: 0.2, end: 0.25 };
    const w = charsToWords(chars);
    for (let i = 0; i < w.length; i++) {
      expect(w[i].end).toBeGreaterThanOrEqual(w[i].start);
      if (i > 0) expect(w[i].start).toBeGreaterThanOrEqual(w[i - 1].end);
    }
  });

  it('returns [] for no characters', () => {
    expect(charsToWords([])).toEqual([]);
  });
});

describe('parseWordsFile', () => {
  it('accepts the narration object format and the plain array format', () => {
    const words = [{ text: 'a', start: 0, end: 0.5 }];
    expect(parseWordsFile({ language: 'en', provider: 'fake', voice: 'v', words })).toEqual(words);
    expect(parseWordsFile(words)).toEqual(words);
    expect(() => parseWordsFile({ nope: 1 })).toThrow();
  });
});
