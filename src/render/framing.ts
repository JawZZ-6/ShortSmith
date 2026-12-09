/**
 * Framing check for preview frames: how much of the tall 9:16 frame the 3D subjects fill. A small subject in the
 * middle of a tall black frame wastes a phone screen; the review rule is 40-80% of the frame height.
 */

/** One object's screen box at a time, measured in the render page (fractions of the frame, y down). */
export interface ScreenBox {
  id: string;
  /** Clipped to the frame. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Unclipped box area as a fraction of the frame (much more than 1 = a backdrop that fills the screen). */
  rawArea: number;
  /** The camera is inside the object's bounds or some of it is behind the camera (a backdrop). */
  surrounds: boolean;
}

export interface FramingReport {
  time: number;
  /** Height of the box around every subject, as a fraction of the frame height. */
  subjectHeight: number;
  /** Area of the biggest single subject, as a fraction of the frame. */
  biggest: number;
  biggestId?: string;
  warning?: string;
}

/** Objects bigger than this many frames (unclipped) are backdrops: a planet behind the action, a star field. */
const BACKDROP_AREA = 1.6;
export const MIN_SUBJECT_HEIGHT = 0.4;
export const MIN_BIGGEST_AREA = 0.06;

/** Where the platform's own UI sits on a Shorts/Reels/TikTok screen (fractions of the frame, y down). */
export const SAFE = { top: 0.08, bottom: 0.82, buttonsX: 0.84, buttonsY0: 0.5, buttonsY1: 0.85 };

/**
 * captionY: the caption line's height on screen (fraction), when the video has captions.
 */
export function framingReport(time: number, boxes: ScreenBox[], captionY?: number): FramingReport | null {
  const subjects = boxes.filter((b) => !b.surrounds && b.rawArea <= BACKDROP_AREA && b.x1 > b.x0 && b.y1 > b.y0);
  if (subjects.length === 0) return null;
  const top = Math.min(...subjects.map((b) => b.y0));
  const bottom = Math.max(...subjects.map((b) => b.y1));
  const subjectHeight = round(bottom - top);
  let biggest = 0;
  let biggestId: string | undefined;
  for (const b of subjects) {
    const a = (b.x1 - b.x0) * (b.y1 - b.y0);
    if (a > biggest) {
      biggest = a;
      biggestId = b.id;
    }
  }
  biggest = round(biggest);
  const report: FramingReport = { time, subjectHeight, biggest, ...(biggestId ? { biggestId } : {}) };
  // A backdrop that fills the frame (a planet's limb) carries the composition, so only an empty frame warns.
  const backdrop = boxes.some((b) => (b.surrounds || b.rawArea > BACKDROP_AREA) && b.x1 > b.x0 && (b.y1 - b.y0) * (b.x1 - b.x0) > 0.35);
  if (!backdrop && (subjectHeight < MIN_SUBJECT_HEIGHT || biggest < MIN_BIGGEST_AREA)) {
    report.warning =
      `At ${time}s the 3D subjects fill only ${pct(subjectHeight)} of the frame height (the biggest, "${biggestId}", ` +
      `covers ${pct(biggest)} of the frame): most of the tall frame is empty. Bring the camera closer or narrow the fov, ` +
      'turn a long subject to a diagonal or 3/4 view, or stack elements vertically, to fill about 40-80% of the height.';
  }
  const big = subjects.find((b) => b.id === biggestId);
  if (big) {
    const cx = (big.x0 + big.x1) / 2;
    const cy = (big.y0 + big.y1) / 2;
    const zone: string[] = [];
    if (cy > SAFE.bottom) zone.push('in the bottom strip where the app shows the title and channel');
    if (cy < SAFE.top) zone.push('in the top strip where the app shows its menu');
    if (cx > SAFE.buttonsX && cy > SAFE.buttonsY0 && cy < SAFE.buttonsY1) zone.push('under the like/comment buttons on the right');
    if (captionY !== undefined && Math.abs(cy - captionY) < 0.05 && big.y1 - big.y0 < 0.3) zone.push('behind the captions');
    if (zone.length) {
      const msg = `At ${time}s the main subject "${biggestId}" sits ${zone.join(' and ')}. Move it or the camera so the subject reads clearly (keep it between about 10% and 75% of the height, away from the right edge).`;
      report.warning = report.warning ? `${report.warning} Also: ${msg}` : msg;
    }
  }
  return report;
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const pct = (n: number) => `${Math.round(n * 100)}%`;
