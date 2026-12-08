import type { Word } from '../src/scene/schema.ts';

/** Burned-in word-timed captions, style "bold-center" (the MVP's only style). */

export const MAX_WORDS = 3;
export const MAX_CHARS = 18;
/** How long a line stays up after its last word when the narration pauses. */
export const HOLD_SEC = 0.5;

export interface CaptionLine {
  words: Word[];
  text: string;
  start: number;
  end: number;
}

const wordSeg = new Intl.Segmenter('en', { granularity: 'word' });
const graphemeSeg = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Word-like segments in a token (punctuation-only tokens count 0). */
function wordCount(text: string): number {
  let n = 0;
  for (const s of wordSeg.segment(text)) if (s.isWordLike) n++;
  return n;
}
function charCount(text: string): number {
  let n = 0;
  for (const _ of graphemeSeg.segment(text)) n++;
  return n;
}
const endsSentence = (text: string) => /[.!?…]["'”’)]*$/.test(text.trim());

export function groupWords(words: Word[]): CaptionLine[] {
  const lines: CaptionLine[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    lines.push({ words: cur, text: cur.map((w) => w.text).join(' '), start: cur[0].start, end: cur[cur.length - 1].end });
    cur = [];
  };
  for (const w of words) {
    if (cur.length) {
      const next = [...cur, w];
      const tooMany = next.reduce((n, x) => n + wordCount(x.text), 0) > MAX_WORDS;
      const tooLong = charCount(next.map((x) => x.text).join(' ')) > MAX_CHARS;
      if (tooMany || tooLong) flush();
    }
    cur.push(w);
    if (endsSentence(w.text)) flush();
  }
  flush();
  return lines;
}

export interface ActiveCaption {
  line: CaptionLine;
  /** Index into line.words of the word being spoken (the last one started). */
  activeIndex: number;
}

export function captionAt(lines: CaptionLine[], t: number): ActiveCaption | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nextStart = i + 1 < lines.length ? lines[i + 1].start : Infinity;
    const until = Math.min(nextStart, line.end + HOLD_SEC);
    if (t >= line.start && t < until) {
      let activeIndex = 0;
      line.words.forEach((w, j) => {
        if (w.start <= t) activeIndex = j;
      });
      return { line, activeIndex };
    }
  }
  return null;
}

export const CAPTION_FONT_FAMILY = 'Shortsmith Captions';

export interface CaptionStyle {
  color?: string;
  highlight?: string;
  stroke?: string;
  placement?: 'lower' | 'center' | 'upper';
  size?: number;
}
const PLACEMENT_Y = { lower: 0.7, center: 0.5, upper: 0.22 } as const;

/** Draws the caption for time t onto a 2D context sized to the frame. */
export function drawCaptions(ctx: CanvasRenderingContext2D, lines: CaptionLine[], t: number, style: CaptionStyle = {}): void {
  const c = captionAt(lines, t);
  if (!c) return;
  const { width, height } = ctx.canvas;
  let size = Math.round(width * 0.085 * (style.size ?? 1));
  const space = () => size * 0.28;
  const measure = () => {
    ctx.font = `800 ${size}px "${CAPTION_FONT_FAMILY}", sans-serif`;
    const widths = c.line.words.map((w) => ctx.measureText(w.text).width);
    return { widths, total: widths.reduce((a, b) => a + b, 0) + space() * (widths.length - 1) };
  };
  let m = measure();
  const maxWidth = width * 0.88;
  if (m.total > maxWidth) {
    size = Math.floor((size * maxWidth) / m.total);
    m = measure();
  }
  const y = Math.round(height * PLACEMENT_Y[style.placement ?? 'lower']);
  let x = (width - m.total) / 2;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(4, size * 0.2);
  ctx.strokeStyle = style.stroke ?? '#000000';
  c.line.words.forEach((w, i) => {
    ctx.strokeText(w.text, x, y);
    ctx.fillStyle = i === c.activeIndex ? (style.highlight ?? '#FFD400') : (style.color ?? '#FFFFFF');
    ctx.fillText(w.text, x, y);
    x += m.widths[i] + space();
  });
  ctx.restore();
}
