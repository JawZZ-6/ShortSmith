import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';

export interface Probe {
  streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; pix_fmt?: string }[];
  format: { duration: string };
}

export function probe(file: string): Probe {
  const out = execFileSync(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' });
  return JSON.parse(out) as Probe;
}

/** Writes a sine-wave WAV of the given length. */
export function writeSine(file: string, seconds: number, freq = 440): void {
  mkdirSync(path.dirname(file), { recursive: true });
  execFileSync(ffmpegPath as unknown as string, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${seconds}:sample_rate=48000`, file]);
}
