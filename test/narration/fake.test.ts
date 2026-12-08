import { afterEach, describe, expect, it } from 'vitest';
import { fakeProvider } from '../../src/narration/fake.ts';
import { getProvider } from '../../src/narration/config.ts';
import { charsToWords } from '../../src/narration/words.ts';

const prev = process.env.SHORTSMITH_TTS;
afterEach(() => {
  if (prev === undefined) delete process.env.SHORTSMITH_TTS;
  else process.env.SHORTSMITH_TTS = prev;
});

describe('fake TTS provider', () => {
  it('3 words → 1.2 s of 24 kHz mono 16-bit PCM and 3 words of timings', async () => {
    const out = await fakeProvider.synthesize('one two three', 'any');
    expect(out.sampleRate).toBe(24000);
    expect(out.pcm.length).toBe(Math.round(1.2 * 24000) * 2);
    const words = charsToWords(out.chars!);
    expect(words.map((w) => w.text)).toEqual(['one', 'two', 'three']);
    expect(words[2].end).toBeCloseTo(1.2, 2);
  });

  it('quotes zero dollars', () => {
    expect(fakeProvider.quote('hello world', 'v')).toEqual({ chars: 11, usd: 0 });
  });
});

describe('getProvider', () => {
  it('SHORTSMITH_TTS=fake forces the fake provider', () => {
    process.env.SHORTSMITH_TTS = 'fake';
    expect(getProvider('en').provider.name).toBe('fake');
  });

  it('refuses a language with no provider configured', () => {
    delete process.env.SHORTSMITH_TTS;
    expect(() => getProvider('ta')).toThrow(/ta/);
  });
});
