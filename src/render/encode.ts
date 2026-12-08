import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';

export function ffmpegPath(): string {
  const p = process.env.SHORTSMITH_FFMPEG || (ffmpegStatic as unknown as string | null);
  if (!p) throw new Error('ffmpeg not found: install ffmpeg-static or set SHORTSMITH_FFMPEG');
  return p;
}

export interface AudioPlan {
  durationSec: number;
  narration?: boolean;
  music?: { gain: number };
}

const fmt = (n: number) => Number(n.toFixed(3)).toString();

/**
 * The -filter_complex audio graph. Input 0 is the video pipe; narration (if any) is input 1,
 * music (if any) the next one, a silent source the last when there is nothing else.
 * Always produces [aout], exactly durationSec long (padded with silence or trimmed).
 * Music is ducked under the voice with sidechaincompress, keyed by the narration.
 */
export function audioFilterGraph(plan: AudioPlan): string {
  const d = fmt(plan.durationSec);
  const fit = `apad,atrim=0:${d},asetpts=N/SR/TB`;
  const norm = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
  if (plan.narration && plan.music) {
    return [
      // Pad the key too: sidechaincompress stops when its key input ends.
      `[1:a]${norm},apad,asplit=2[narr][key]`,
      `[2:a]${norm},volume=${fmt(plan.music.gain)}dB[mus]`,
      `[mus][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[ducked]`,
      `[narr][ducked]amix=inputs=2:duration=longest:normalize=0,${fit}[aout]`,
    ].join(';');
  }
  if (plan.narration) return `[1:a]${norm},${fit}[aout]`;
  if (plan.music) return `[1:a]${norm},volume=${fmt(plan.music.gain)}dB,${fit}[aout]`;
  return `anullsrc=r=48000:cl=stereo,${fit}[aout]`;
}

export interface EncoderOptions {
  output: string;
  fps: number;
  durationSec: number;
  narrationFile?: string;
  music?: { file: string; gain: number };
}

export interface Encoder {
  filterGraph: string;
  /** Writes one PNG frame, waiting for ffmpeg to drain when its pipe is full. */
  write(png: Buffer): Promise<void>;
  /** Closes the input and waits for ffmpeg to finish writing the file. */
  finish(): Promise<void>;
  /** Kills ffmpeg (the caller removes the partial output). */
  abort(): Promise<void>;
}

export function encoderArgs(opts: EncoderOptions): { args: string[]; filterGraph: string } {
  const filterGraph = audioFilterGraph({
    durationSec: opts.durationSec,
    narration: !!opts.narrationFile,
    music: opts.music ? { gain: opts.music.gain } : undefined,
  });
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(opts.fps), '-c:v', 'png', '-i', 'pipe:0'];
  if (opts.narrationFile) args.push('-i', opts.narrationFile);
  if (opts.music) args.push('-stream_loop', '-1', '-i', opts.music.file);
  args.push(
    '-filter_complex', filterGraph,
    '-map', '0:v', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(opts.fps),
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    '-shortest', '-movflags', '+faststart',
    '-f', 'mp4', opts.output,
  );
  return { args, filterGraph };
}

export function startEncoder(opts: EncoderOptions): Encoder {
  const { args, filterGraph } = encoderArgs(opts);
  const proc: ChildProcessWithoutNullStreams = spawn(ffmpegPath(), args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  proc.stderr.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-4000);
  });
  proc.stdout.resume();
  let failure: Error | null = null;
  const exited = new Promise<number | null>((resolve) => {
    proc.on('error', (err) => {
      failure = err;
      resolve(null);
    });
    proc.on('close', (code) => resolve(code));
  });
  proc.stdin.on('error', (err) => {
    failure ??= err;
  });
  const describe = () => new Error(`ffmpeg failed${failure ? `: ${failure.message}` : ''}${stderr ? `\n${stderr.trim()}` : ''}`);

  return {
    filterGraph,
    async write(png) {
      if (failure || proc.exitCode !== null) throw describe();
      if (!proc.stdin.write(png)) {
        await new Promise<void>((resolve, reject) => {
          const onDrain = () => {
            proc.off('close', onClose);
            resolve();
          };
          const onClose = () => {
            proc.stdin.off('drain', onDrain);
            reject(describe());
          };
          proc.stdin.once('drain', onDrain);
          proc.once('close', onClose);
        });
      }
    },
    async finish() {
      proc.stdin.end();
      const code = await exited;
      if (code !== 0) throw describe();
    },
    async abort() {
      if (proc.exitCode === null) {
        proc.stdin.destroy();
        proc.kill('SIGKILL');
      }
      await exited;
    },
  };
}
