import type { Overlay } from '../scene/schema.ts';
import { clamp01, ease } from './ease.ts';

/** How an overlay looks at time t (craft addendum §9). Pure, so the render page and tests share it. */
export interface OverlayFrame {
  visible: boolean;
  alpha: number;
  /** Size multiplier: a pop enter overshoots past 1, a pop exit gathers (anticipation) then shrinks. */
  scale: number;
  /** Vertical offset as a fraction of the frame height (slide enter). */
  offsetY: number;
  /** How much of a line, arrow or ring is drawn (0-1). */
  drawn: number;
  /** The text to show now (typed text, or the counter's current value). */
  text: string;
}

function windows(o: Overlay): { enter: number; exit: number } {
  const len = Math.max(0, o.end - o.start);
  return { enter: Math.min(0.5, len / 3), exit: Math.min(0.35, len / 4) };
}

function counterText(o: Extract<Overlay, { type: 'counter' }>, t: number): string {
  const countEnd = o.countEnd ?? o.start + 0.6 * (o.end - o.start);
  const u = countEnd > o.start ? (t - o.start) / (countEnd - o.start) : 1;
  const v = o.from + (o.to - o.from) * ease(o.ease, clamp01(u));
  const shown = u >= 1 ? o.to : v;
  return `${o.prefix}${shown.toFixed(o.decimals)}${o.suffix}`;
}

export function overlayState(o: Overlay, t: number): OverlayFrame {
  const base = o.type === 'counter' ? counterText(o, t) : o.type === 'text' || o.type === 'label' ? o.text : '';
  if (t < o.start || t > o.end) return { visible: false, alpha: 0, scale: 1, offsetY: 0, drawn: 0, text: base };
  const w = windows(o);
  const e = w.enter > 0 ? clamp01((t - o.start) / w.enter) : 1;
  const x = w.exit > 0 ? clamp01((o.end - t) / w.exit) : 1;
  let alpha = 1;
  let scale = 1;
  let offsetY = 0;
  let drawn = 1;
  let text = base;
  switch (o.enter) {
    case 'pop':
      scale = ease('backOut', e);
      alpha = Math.min(1, e * 3);
      break;
    case 'fade':
      alpha = ease('out', e);
      break;
    case 'slide':
      alpha = ease('out', e);
      offsetY = (1 - ease('backOut', e)) * 0.04;
      break;
    case 'draw':
      drawn = ease('inOut', e);
      break;
    case 'type': {
      // About 25 characters per second, at least the enter window.
      const dur = Math.max(w.enter, base.length * 0.04);
      const n = Math.floor(base.length * clamp01((t - o.start) / dur));
      text = base.slice(0, n);
      break;
    }
    case 'none':
      break;
  }
  switch (o.exit) {
    case 'fade':
      alpha *= ease('out', x);
      break;
    case 'pop':
      // backIn dips below 0 first: the graphic swells a little (anticipation), then shrinks away.
      scale *= 1 - ease('backIn', 1 - x);
      alpha *= Math.min(1, x * 3);
      break;
    case 'none':
      break;
  }
  return { visible: alpha > 0.001 && scale > 0.001, alpha: clamp01(alpha), scale: Math.max(0, scale), offsetY, drawn, text };
}
