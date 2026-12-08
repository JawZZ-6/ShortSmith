import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { projectDir } from '../config.ts';
import { confirmSpend } from '../cost/confirm.ts';
import { record } from '../cost/ledger.ts';
import { draftFromFiles, prepareStep } from '../project/inputs.ts';
import { withLock } from '../project/lock.ts';
import { ffmpegPath } from '../render/encode.ts';
import type { Word } from '../scene/schema.ts';
import { getProvider } from './config.ts';
import type { TtsProvider } from './provider.ts';
import { charsToWords } from './words.ts';

const run = promisify(execFile);

/** Final narration format (plan 2): WAV, mono, 44.1 kHz, 16-bit PCM. */
export const NARRATION_RATE = 44100;
const MIN_SEC = 30;
const MAX_SEC = 60;

export type AlignFn = (wavPath: string, scriptText: string) => Promise<Word[]>;

export interface NarrateOptions {
  /** Overrides the language's configured provider (tests). */
  provider?: TtsProvider;
  voice?: string;
  /** Word aligner for providers without timings; null disables it. Default: the local Whisper aligner. */
  align?: AlignFn | null;
}

export interface NarrateResult {
  file: string;
  words: number;
  durationSec: number;
  usd: number;
  provider: string;
  voice: string;
  warning?: string;
}

/** A minimal RIFF/WAVE header for mono 16-bit PCM. */
export function wavHeader(dataBytes: number, sampleRate: number): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + dataBytes, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(dataBytes, 40);
  return h;
}

async function defaultAlign(): Promise<AlignFn> {
  const mod = await import('./align.ts');
  return mod.alignWords;
}

/**
 * Narrates the approved script (spec §5 step 2): quote → user confirms the cost → synthesize → resample to
 * 44.1 kHz → words.json. Files are written as *.partial and renamed only when everything succeeded. The cost is
 * recorded as soon as the provider has charged; if a later step fails, the paid audio is kept (narration.raw-*.wav).
 */
export async function runNarrate(server: McpServer, id: string, opts: NarrateOptions = {}): Promise<NarrateResult> {
  const state = await prepareStep(id, 'narration');
  const dir = projectDir(id);
  const text = (await readFile(path.join(dir, 'script.md'), 'utf8')).trim();
  if (!text) throw new Error('script.md is empty');

  const configured = opts.provider ? null : getProvider(state.language);
  const provider = opts.provider ?? configured!.provider;
  const voice = opts.voice ?? configured?.voice ?? 'default';
  const quote = provider.quote(text, voice);
  const paid = quote.usd > 0;

  const audioDir = path.join(dir, 'audio');
  await mkdir(audioDir, { recursive: true });
  // Paid audio is kept under a unique name if anything after the synthesis fails, so a retry need not pay again.
  const raw = path.join(audioDir, paid ? `narration.raw-${Date.now()}.wav` : 'narration.raw.partial.wav');
  const wavPartial = path.join(audioDir, 'narration.partial.wav');
  const wordsPartial = path.join(audioDir, 'words.partial.json');
  let rawWritten = false;
  const cleanup = () =>
    Promise.all([...(paid && rawWritten ? [] : [raw]), wavPartial, wordsPartial].map((f) => rm(f, { force: true, maxRetries: 3, retryDelay: 100 })));
  try {
    // Budget check, the user's OK, the paid call and its ledger entry happen under one lock per video, so parallel
    // paid calls cannot both pass the budget check.
    const synth = await withLock(`spend:${id}`, async () => {
      const ok = await confirmSpend(server, id, 'narration', `Narration of ${quote.chars} characters (${provider.name}, voice ${voice})`, quote.usd);
      if (ok !== 'ok') throw new Error(ok.refused);
      const s = await provider.synthesize(text, voice);
      // Charged from here on: record it before anything else can fail.
      if (paid) await record(id, 'narration', `Narration of ${quote.chars} characters (${provider.name})`, quote.usd);
      return s;
    });
    if (synth.pcm.length < 2) throw new Error(`${provider.name} returned no audio`);
    await writeFile(raw, Buffer.concat([wavHeader(synth.pcm.length, synth.sampleRate), synth.pcm]));
    rawWritten = true;
    await run(
      ffmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-ar', String(NARRATION_RATE), '-ac', '1', '-c:a', 'pcm_s16le', '-map_metadata', '-1', '-fflags', '+bitexact', '-f', 'wav', wavPartial],
      { windowsHide: true },
    );
    const durationSec = Math.round((synth.pcm.length / 2 / synth.sampleRate) * 1000) / 1000;

    let words: Word[];
    if (synth.chars && synth.chars.length > 0) {
      words = charsToWords(synth.chars);
    } else {
      const align = opts.align === undefined ? await defaultAlign() : opts.align;
      if (!align) throw new Error(`${provider.name} returned no word timings and no aligner is available`);
      words = await align(wavPartial, text);
    }
    if (words.length === 0) throw new Error('The narration has no words to caption');
    await writeFile(wordsPartial, JSON.stringify({ language: state.language, provider: provider.name, voice, words }, null, 2) + '\n', 'utf8');

    await rename(wavPartial, path.join(audioDir, 'narration.wav'));
    await rename(wordsPartial, path.join(audioDir, 'words.json'));
    await rm(raw, { force: true });
    await draftFromFiles(id, 'narration');

    let warning: string | undefined;
    if (durationSec > MAX_SEC) warning = `The narration lasts ${durationSec.toFixed(1)} s, longer than a ${MAX_SEC} s Short. Trim the script.`;
    else if (durationSec < MIN_SEC) warning = `The narration lasts ${durationSec.toFixed(1)} s, shorter than the ${MIN_SEC} s minimum we aim for. Consider a longer script.`;
    return {
      file: path.join(audioDir, 'narration.wav'),
      words: words.length,
      durationSec,
      usd: quote.usd,
      provider: provider.name,
      voice,
      ...(warning ? { warning } : {}),
    };
  } catch (err) {
    await cleanup();
    if (paid && rawWritten) {
      throw new Error(
        `${(err as Error).message} The narration was paid for (about $${quote.usd.toFixed(2)}, recorded in costs.json); the audio you paid for is kept at ${raw}.`,
      );
    }
    throw err;
  }
}
