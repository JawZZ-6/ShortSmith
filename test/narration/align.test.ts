import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alignWords, mapOntoScript, scriptWords } from '../../src/narration/align.ts';
import { FIXTURES } from '../helpers/workspace.ts';

describe('mapOntoScript', () => {
  it('keeps the script text and takes recognized times for matching words', () => {
    const rec = [
      { text: 'Hello', start: 0.1, end: 0.4 },
      { text: 'world', start: 0.5, end: 0.9 },
    ];
    expect(mapOntoScript(['Hello,', 'world!'], rec, 1)).toEqual([
      { text: 'Hello,', start: 0.1, end: 0.4 },
      { text: 'world!', start: 0.5, end: 0.9 },
    ]);
  });

  it('interpolates script words the recognizer missed, monotonically', () => {
    const rec = [
      { text: 'one', start: 0, end: 0.5 },
      { text: 'four', start: 2, end: 2.5 },
    ];
    const w = mapOntoScript(['one', 'two', 'three', 'four'], rec, 3);
    expect(w.map((x) => x.text)).toEqual(['one', 'two', 'three', 'four']);
    expect(w[1].start).toBeCloseTo(0.5);
    expect(w[2].end).toBeCloseTo(2);
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBeGreaterThanOrEqual(w[i - 1].end);
  });

  it('handles a misrecognized word and a trailing unrecognized tail', () => {
    const rec = [
      { text: 'ducks', start: 0, end: 0.4 },
      { text: 'quack', start: 0.5, end: 0.9 },
    ];
    const w = mapOntoScript(['Ducks', 'quacked', 'loudly'], rec, 2);
    expect(w[1]).toMatchObject({ text: 'quacked', start: 0.5, end: 0.9 });
    expect(w[2].start).toBeCloseTo(0.9);
    expect(w[2].end).toBeCloseTo(2);
  });

  it('script tokenization drops emoji-only tokens', () => {
    expect(scriptWords('Hi 🦆 there, $5!')).toEqual(['Hi', 'there,', '$5!']);
  });
});

// @slow: downloads the Whisper model (~290 MB) once into ~/shortsmith/models. Run with SHORTSMITH_SLOW=1.
describe.skipIf(process.env.SHORTSMITH_SLOW !== '1')('@slow alignWords (Whisper)', () => {
  it('aligns a real speech clip within 0.25 s of the reference timings', { timeout: 600_000 }, async () => {
    process.env.SHORTSMITH_MODELS ??= path.join(os.homedir(), 'shortsmith', 'models');
    const dir = path.join(FIXTURES, 'speech');
    const ref = JSON.parse(readFileSync(path.join(dir, 'words.json'), 'utf8').replace(/^\uFEFF/, ''));
    const refWords = [...ref.words].sort((a: { start: number }, b: { start: number }) => a.start - b.start);
    const words = await alignWords(path.join(dir, 'hello.wav'), ref.text);
    expect(words.map((w) => w.text)).toEqual(scriptWords(ref.text));
    for (let i = 0; i < words.length; i++) {
      expect(Math.abs(words[i].start - refWords[i].start)).toBeLessThan(0.25);
      if (i > 0) expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].end);
    }
  });
});
