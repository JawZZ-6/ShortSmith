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
  /** Sound effects and ambience (the effects bus), one input each after narration and music. */
  effects?: { gainDb: number; delaySec: number; loop?: boolean }[];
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
  if (plan.effects?.length) return effectsGraph(plan, d, fit, norm);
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

/**
 * The graph with an effects bus: each effect is delayed to its time (or looped and trimmed, for ambience), the effects are
 * summed, and both music (strongly, ratio 8) and the effects (lightly, ratio 3) are ducked under the narration.
 */
function effectsGraph(plan: AudioPlan, d: string, fit: string, norm: string): string {
  const parts: string[] = [];
  let input = 1;
  const narr = plan.narration ? input++ : 0;
  const mus = plan.music ? input++ : 0;
  const fx = plan.effects!;
  fx.forEach((e, i) => {
    const place = e.loop ? `atrim=0:${d}` : `adelay=delays=${Math.round(e.delaySec * 1000)}:all=1`;
    parts.push(`[${input + i}:a]${norm},volume=${fmt(e.gainDb)}dB,${place}[e${i}]`);
  });
  parts.push(
    fx.length === 1 ? '[e0]anull[fx]' : `${fx.map((_, i) => `[e${i}]`).join('')}amix=inputs=${fx.length}:duration=longest:normalize=0[fx]`,
  );
  const mix: string[] = [];
  if (narr) {
    const keys = plan.music ? ['kmus', 'kfx'] : ['kfx'];
    parts.push(`[${narr}:a]${norm},apad,asplit=${keys.length + 1}[narr]${keys.map((k) => `[${k}]`).join('')}`);
    mix.push('[narr]');
    if (plan.music) {
      parts.push(`[${mus}:a]${norm},volume=${fmt(plan.music.gain)}dB[mus]`);
      parts.push('[mus][kmus]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[ducked]');
      mix.push('[ducked]');
    }
    parts.push('[fx]apad[fxp]', '[fxp][kfx]sidechaincompress=threshold=0.03:ratio=3:attack=20:release=300[fxd]');
    mix.push('[fxd]');
  } else {
    if (plan.music) {
      parts.push(`[${mus}:a]${norm},volume=${fmt(plan.music.gain)}dB,atrim=0:${d}[mus]`);
      mix.push('[mus]');
    }
    mix.push('[fx]');
  }
  parts.push(mix.length === 1 ? `${mix[0]}${fit}[aout]` : `${mix.join('')}amix=inputs=${mix.length}:duration=longest:normalize=0,${fit}[aout]`);
  return parts.join(';');
}

export interface EncoderOptions {
  output: string;
  fps: number;
  durationSec: number;
  narrationFile?: string;
  music?: { file: string; gain: number };
  effects?: { file: string; gainDb: number; delaySec: number; loop?: boolean }[];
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
    effects: opts.effects?.map(({ gainDb, delaySec, loop }) => ({ gainDb, delaySec, loop })),
  });
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(opts.fps), '-c:v', 'png', '-i', 'pipe:0'];
  if (opts.narrationFile) args.push('-i', opts.narrationFile);
  if (opts.music) args.push('-stream_loop', '-1', '-i', opts.music.file);
  for (const e of opts.effects ?? []) args.push(...(e.loop ? ['-stream_loop', '-1'] : []), '-i', e.file);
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
      // ffmpeg should finish within seconds of the last frame; never let a stuck encoder hold the tool call forever.
      const limitSec = Number(process.env.SHORTSMITH_ENCODE_TIMEOUT_SEC) || 600;
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), limitSec * 1000);
      });
      const code = await Promise.race([exited, late]).finally(() => clearTimeout(timer));
      if (code === 'late') {
        proc.kill('SIGKILL');
        await exited;
        throw new Error(`ffmpeg did not finish writing the video within ${limitSec} s after the last frame and was stopped. Render again; if it repeats, report it.`);
      }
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
