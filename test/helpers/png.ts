import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ffmpegPath from 'ffmpeg-static';

/** Width/height from a PNG's IHDR chunk. */
export function pngSize(buf: Buffer): { width: number; height: number } {
  expect8(buf);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
function expect8(buf: Buffer) {
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a PNG');
}

/** Decodes a PNG (file path or bytes) to RGB pixels via ffmpeg. */
export function pngPixels(input: string | Buffer): { width: number; height: number; at(x: number, y: number): [number, number, number] } {
  const buf = typeof input === 'string' ? readFileSync(input) : input;
  const { width, height } = pngSize(buf);
  const raw = execFileSync(ffmpegPath as unknown as string, ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], {
    input: buf,
    maxBuffer: width * height * 3 + 1024,
  });
  return {
    width,
    height,
    at: (x, y) => {
      const o = (y * width + x) * 3;
      return [raw[o], raw[o + 1], raw[o + 2]];
    },
  };
}
