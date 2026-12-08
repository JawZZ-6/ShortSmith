import type { Word } from '../scene/schema.ts';
import type { CharTiming } from './provider.ts';

export type { CharTiming } from './provider.ts';

/** Emoji and the joiners/modifiers that build them; never spoken, so never captioned. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f\u20e3]/gu;
const SPOKEN = /[\p{L}\p{N}]/u;

/**
 * Groups character timings into caption words: whitespace separates words, a word runs from its first
 * character's start to its last character's end. Emoji are removed, and tokens with no letter or digit
 * (emoji, dashes) are dropped. Times are clamped so words never overlap or run backwards.
 */
export function charsToWords(chars: CharTiming[]): Word[] {
  const words: Word[] = [];
  let cur: CharTiming[] = [];
  const flush = () => {
    if (cur.length === 0) return;
    const text = cur.map((c) => c.char).join('').replace(EMOJI, '');
    if (SPOKEN.test(text)) {
      const prevEnd = words.length ? words[words.length - 1].end : 0;
      const start = Math.max(cur[0].start, prevEnd, 0);
      const end = Math.max(cur[cur.length - 1].end, ...cur.map((c) => c.end), start);
      words.push({ text, start, end });
    }
    cur = [];
  };
  for (const c of chars) {
    if (/^\s+$/u.test(c.char)) flush();
    else cur.push(c);
  }
  flush();
  return words;
}
