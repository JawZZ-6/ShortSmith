import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { workspaceRoot } from '../config.ts';
import { ffmpegPath } from '../render/encode.ts';
import type { Word } from '../scene/schema.ts';
import { charsToWords } from './words.ts';

const run = promisify(execFile);

/**
 * Local forced-alignment fallback (spec §6.8): Whisper with word timestamps via transformers.js, run in-process.
 * Model: onnx-community/whisper-base.en_timestamped (Hugging Face, checked 2026-12-08), downloaded once into
 * <SHORTSMITH_HOME>/models (or SHORTSMITH_MODELS). Only loaded when a TTS provider returns no usable timings.
 */
export const WHISPER_MODEL = 'onnx-community/whisper-base.en_timestamped';

export function modelsDir(): string {
  return process.env.SHORTSMITH_MODELS?.trim() || path.join(workspaceRoot(), 'models');
}

interface Chunk {
  text: string;
  timestamp: [number, number | null];
}
type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<{ text: string; chunks?: Chunk[] }>;

let asrPromise: Promise<Asr> | null = null;

async function loadAsr(): Promise<Asr> {
  asrPromise ??= (async () => {
    const tf = await import('@huggingface/transformers');
    tf.env.cacheDir = modelsDir();
    tf.env.allowLocalModels = false;
    const pipe = await tf.pipeline('automatic-speech-recognition', WHISPER_MODEL, { dtype: 'fp32' });
    return pipe as unknown as Asr;
  })();
  try {
    return await asrPromise;
  } catch (err) {
    asrPromise = null;
    throw new Error(`Could not load the Whisper aligner (${WHISPER_MODEL}): ${(err as Error).message}`);
  }
}

/** Decodes any audio file to 16 kHz mono float32 samples. */
async function decode16k(file: string): Promise<Float32Array> {
  const { stdout } = await run(ffmpegPath(), ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], {
    encoding: 'buffer',
    maxBuffer: 1024 * 1024 * 1024,
    windowsHide: true,
  });
  const buf = stdout as unknown as Buffer;
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Float32Array(copy.buffer, 0, Math.floor(buf.byteLength / 4));
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');

/** 0 for equal tokens, 0.6 for similar ones (shared prefix of 3+ letters, or one inside the other), else 1.4. */
function subCost(x: string, y: string): number {
  if (x === y) return 0;
  if (x && y && (x.startsWith(y) || y.startsWith(x) || (x.length >= 3 && y.length >= 3 && x.slice(0, 3) === y.slice(0, 3)))) return 0.6;
  return 1.4;
}

/** Script words as captions will show them (same tokenization as charsToWords). */
export function scriptWords(text: string): string[] {
  return charsToWords([...text].map((char) => ({ char, start: 0, end: 0 }))).map((w) => w.text);
}

/**
 * Maps recognized words (with times) onto the script's words in order. The script text wins; recognized times
 * are taken for words that match (edit-distance alignment), and the rest are interpolated between neighbours.
 */
export function mapOntoScript(script: string[], recognized: Word[], audioSec: number): Word[] {
  const n = script.length;
  const m = recognized.length;
  const a = script.map(norm);
  const b = recognized.map((w) => norm(w.text));
  // Token-level edit distance. A substitution of similar tokens is cheap, of different ones dearer (but still cheaper
  // than a delete + insert), so misheard words keep their slot and unrelated words don't steal a neighbour's.
  const cost: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sub = subCost(a[i - 1], b[j - 1]);
      cost[i][j] = Math.min(cost[i - 1][j - 1] + sub, cost[i - 1][j] + 1, cost[i][j - 1] + 1);
    }
  }
  const match: (number | null)[] = new Array(n).fill(null);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const sub = subCost(a[i - 1], b[j - 1]);
    if (Math.abs(cost[i][j] - (cost[i - 1][j - 1] + sub)) < 1e-9) {
      match[i - 1] = j - 1;
      i--;
      j--;
    } else if (Math.abs(cost[i][j] - (cost[i - 1][j] + 1)) < 1e-9) i--;
    else j--;
  }
  const out: (Word | null)[] = script.map((text, i) => {
    const j = match[i];
    return j === null ? null : { text, start: recognized[j].start, end: recognized[j].end };
  });
  // Interpolate unmatched runs between anchors, weighted by word length.
  for (let i = 0; i < n; ) {
    if (out[i]) {
      i++;
      continue;
    }
    let k = i;
    while (k < n && !out[k]) k++;
    const from = i > 0 ? out[i - 1]!.end : 0;
    const to = k < n ? out[k]!.start : Math.max(audioSec, from);
    const weights = script.slice(i, k).map((w) => Math.max(1, w.length));
    const total = weights.reduce((s, w) => s + w, 0);
    let t = from;
    for (let x = i; x < k; x++) {
      const d = ((to - from) * weights[x - i]) / total;
      out[x] = { text: script[x], start: t, end: t + d };
      t += d;
    }
    i = k;
  }
  // Monotonic clamp.
  const words = out as Word[];
  for (let i = 0; i < words.length; i++) {
    const prevEnd = i > 0 ? words[i - 1].end : 0;
    words[i].start = Math.max(words[i].start, prevEnd);
    words[i].end = Math.max(words[i].end, words[i].start);
    words[i].start = Math.round(words[i].start * 1000) / 1000;
    words[i].end = Math.round(words[i].end * 1000) / 1000;
  }
  return words;
}

/** Word timings for `scriptText` spoken in `wavPath`, from local Whisper. */
export async function alignWords(wavPath: string, scriptText: string): Promise<Word[]> {
  const audio = await decode16k(wavPath);
  const asr = await loadAsr();
  const result = await asr(audio, { return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5 });
  const recognized: Word[] = (result.chunks ?? [])
    .filter((c) => norm(c.text) !== '')
    .map((c) => ({ text: c.text.trim(), start: c.timestamp[0], end: c.timestamp[1] ?? c.timestamp[0] }));
  return mapOntoScript(scriptWords(scriptText), recognized, audio.length / 16000);
}

/** What local Whisper hears in `wavPath`, as plain text: a check that narration is real, intelligible speech. */
export async function transcribe(wavPath: string): Promise<string> {
  const audio = await decode16k(wavPath);
  const asr = await loadAsr();
  const result = await asr(audio, { chunk_length_s: 30, stride_length_s: 5 });
  return result.text.trim();
}
