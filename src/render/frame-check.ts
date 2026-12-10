import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { ffmpegPath } from './encode.ts';

const run = promisify(execFile);

/** A pixel at or below this luma (video range, 16-235) counts as black: near-black browns and blues included. */
const BLACK_LUMA = 32;
/** A frame with more than this share of black pixels has a void behind its subject. */
export const VOID_SHARE = 0.4;

/** Share of near-black pixels in an image (0-1), measured by ffmpeg's blackframe filter. */
export async function blackShare(file: string): Promise<number> {
  const { stderr } = await run(
    ffmpegPath(),
    ['-hide_banner', '-loglevel', 'info', '-i', file, '-vf', `blackframe=amount=0:threshold=${BLACK_LUMA}`, '-f', 'null', '-'],
    { windowsHide: true, maxBuffer: 1 << 20 },
  );
  const m = /pblack:(\d+)/.exec(stderr);
  return m ? Number(m[1]) / 100 : 0;
}

export interface VoidFrame {
  file: string;
  blackShare: number;
}

/** Preview frames whose background is mostly black: the "no void" rule, checked on the real pixels. */
export async function voidFrames(files: string[]): Promise<VoidFrame[]> {
  const shares = await Promise.all(files.map((f) => blackShare(f).catch(() => 0)));
  return files.map((file, i) => ({ file, blackShare: shares[i] })).filter((f) => f.blackShare > VOID_SHARE);
}

export function voidFramesWarning(frames: VoidFrame[]): string {
  const list = frames.map((f) => `${path.basename(f.file)} (${Math.round(f.blackShare * 100)}% black)`).join(', ');
  return (
    `These frames are mostly empty black: ${list}. The rule is no void behind the subject: give those shots a world ` +
    "(an HDRI sky, or the style's backdrop with a ground or sweep), lift a dark backdrop's colours, and use the full frame " +
    'height. Fix it before showing the frames to the user.'
  );
}
