import { execFileSync, spawnSync } from 'node:child_process';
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

/** Mean volume (dB) of the audio between start and start+seconds. */
export function meanVolume(file: string, start: number, seconds: number): number {
  const r = spawnSync(ffmpegPath as unknown as string, ['-hide_banner', '-ss', String(start), '-t', String(seconds), '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], {
    encoding: 'utf8',
  });
  const m = /mean_volume: (-?[\d.]+|-inf) dB/.exec(r.stderr);
  if (!m) throw new Error(`no volumedetect output:\n${r.stderr}`);
  return m[1] === '-inf' ? -Infinity : Number(m[1]);
}
