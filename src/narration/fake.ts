import type { CharTiming, TtsProvider } from './provider.ts';

const RATE = 24000;
const WORD_SEC = 0.4;

/**
 * Offline provider for tests and free dry runs: a soft tone per word (0.4 s each, with a short gap), and exact
 * character timings. Costs nothing.
 */
export const fakeProvider: TtsProvider = {
  name: 'fake',
  quote(text) {
    return { chars: text.length, usd: 0 };
  },
  async synthesize(text) {
    const chars: CharTiming[] = [];
    const tokens = [...text.matchAll(/\S+|\s+/gu)].map((m) => m[0]);
    let wordIndex = 0;
    for (const tok of tokens) {
      const t0 = wordIndex * WORD_SEC;
      if (/^\s+$/u.test(tok)) {
        for (const ch of tok) chars.push({ char: ch, start: t0, end: t0 });
        continue;
      }
      const glyphs = [...tok];
      const each = WORD_SEC / glyphs.length;
      glyphs.forEach((ch, i) => chars.push({ char: ch, start: t0 + i * each, end: t0 + (i + 1) * each }));
      wordIndex++;
    }
    const samples = Math.round(wordIndex * WORD_SEC * RATE);
    const pcm = Buffer.alloc(samples * 2);
    const perWord = WORD_SEC * RATE;
    for (let i = 0; i < samples; i++) {
      const inWord = (i % perWord) / perWord;
      // Tone for the first 85% of each word, silence in the gap.
      const env = inWord < 0.85 ? Math.sin((Math.PI * inWord) / 0.85) : 0;
      const freq = 180 + 40 * (Math.floor(i / perWord) % 3);
      pcm.writeInt16LE(Math.round(0.3 * env * 32767 * Math.sin((2 * Math.PI * freq * i) / RATE)), i * 2);
    }
    return { pcm, sampleRate: RATE, chars };
  },
};
