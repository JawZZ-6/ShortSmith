import { describe, expect, it } from 'vitest';
import { captionAt, groupWords } from '../../render-page/captions.ts';
import type { Word } from '../../src/scene/schema.ts';

const w = (text: string, start: number, end: number): Word => ({ text, start, end });
const words = [
  w('Ducks', 0.0, 0.4),
  w('can', 0.4, 0.6),
  w('sleep', 0.6, 1.0),
  w('with', 1.0, 1.2),
  w('one', 1.2, 1.4),
  w('eye', 1.4, 1.7),
  w('open.', 1.7, 2.2),
  w('Seriously', 3.0, 3.5),
];

describe('groupWords', () => {
  it('puts at most 3 words on a line', () => {
    const lines = groupWords(words);
    for (const l of lines) expect(l.words.length).toBeLessThanOrEqual(3);
    expect(lines[0].words.map((x) => x.text)).toEqual(['Ducks', 'can', 'sleep']);
  });

  it('keeps lines within 18 characters when words allow it', () => {
    const lines = groupWords([w('Extraordinary', 0, 1), w('situations', 1, 2), w('ok', 2, 3)]);
    expect(lines.map((l) => l.text)).toEqual(['Extraordinary', 'situations ok']);
    for (const l of lines) expect([...l.text].length).toBeLessThanOrEqual(18);
  });

  it('gives a single over-long word its own line', () => {
    const lines = groupWords([w('a', 0, 1), w('supercalifragilisticexpialidocious', 1, 2), w('b', 2, 3)]);
    expect(lines.map((l) => l.text)).toEqual(['a', 'supercalifragilisticexpialidocious', 'b']);
  });

  it('ends a line after sentence punctuation', () => {
    const lines = groupWords(words);
    const withOpen = lines.find((l) => l.words.some((x) => x.text === 'open.'))!;
    expect(withOpen.words.at(-1)!.text).toBe('open.');
    expect(lines.at(-1)!.text).toBe('Seriously');
  });

  it('does not count punctuation-only tokens as words', () => {
    const lines = groupWords([w('one', 0, 1), w('—', 1, 1.1), w('two', 1.1, 2), w('three', 2, 3)]);
    expect(lines[0].words.map((x) => x.text)).toEqual(['one', '—', 'two', 'three']);
  });
});

describe('captionAt', () => {
  const lines = groupWords(words);

  it('shows nothing before the first word', () => {
    expect(captionAt(lines, -0.1)).toBeNull();
  });

  it('highlights the word being spoken', () => {
    const c = captionAt(lines, 0.5)!;
    expect(c.line.text).toBe('Ducks can sleep');
    expect(c.activeIndex).toBe(1);
  });

  it('holds the last line briefly in a pause, then clears it', () => {
    expect(captionAt(lines, 2.4)?.line.words.at(-1)?.text).toBe('open.');
    expect(captionAt(lines, 2.9)).toBeNull();
    expect(captionAt(lines, 3.1)?.line.text).toBe('Seriously');
  });
});
