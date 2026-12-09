import { modelsDir } from './align.ts';
import type { Synthesis, TtsProvider } from './provider.ts';

/**
 * Free local narration with Kokoro-82M (Apache-2.0 model, kokoro-js Apache-2.0; its phonemizer embeds eSpeak NG, which is
 * GPL-3.0). Runs on the CPU in this process with the project's transformers.js; the model (about 90 MB at q8) is downloaded once into the models folder.
 * Kokoro returns no timings, so narrate() aligns the words with the local Whisper aligner.
 */
export const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const KOKORO_DEFAULT_VOICE = 'af_heart';
/** American (a*) and British (b*) English voices; f = female, m = male. af_heart and af_bella are the best rated. */
export const KOKORO_VOICES = [
  'af_heart', 'af_alloy', 'af_aoede', 'af_bella', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky',
  'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa',
  'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily', 'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis',
] as const;

/** Pause inserted between the sentences Kokoro speaks one at a time. */
const SENTENCE_GAP_SEC = 0.15;

/** The part of kokoro-js's KokoroTTS this provider uses. */
export interface KokoroEngine {
  stream(text: string, opts?: { voice?: string }): AsyncIterable<{ audio: { audio: Float32Array; sampling_rate: number } }>;
}

async function loadEngine(): Promise<KokoroEngine> {
  // kokoro-js shares the project's transformers.js (package.json "overrides"): two copies would load two different
  // onnxruntime and sharp native libraries into one process, which fails on Windows.
  const tf = await import('@huggingface/transformers');
  tf.env.cacheDir = modelsDir();
  tf.env.allowLocalModels = false;
  const { KokoroTTS, TextSplitterStream } = await import('kokoro-js');
  const dtype = (process.env.SHORTSMITH_KOKORO_DTYPE?.trim() || 'q8') as 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';
  const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype, device: 'cpu' });
  return {
    stream(text, opts) {
      // kokoro-js 1.2.1 never closes the splitter it makes for a plain string, so its stream would wait forever after
      // the last sentence: pass a closed splitter instead.
      const splitter = new TextSplitterStream();
      splitter.push(text);
      splitter.close();
      return tts.stream(splitter, { voice: opts?.voice as never }) as unknown as AsyncIterable<{ audio: { audio: Float32Array; sampling_rate: number } }>;
    },
  };
}

function withDeadline<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

export function createKokoroProvider(load: () => Promise<KokoroEngine> = loadEngine): TtsProvider {
  let engine: Promise<KokoroEngine> | null = null;
  const getEngine = async () => {
    // The first load downloads about 90 MB; a stalled download must fail with a message instead of hanging the tool call.
    const limitSec = Number(process.env.SHORTSMITH_KOKORO_LOAD_TIMEOUT_SEC) || 600;
    engine ??= withDeadline(load(), limitSec * 1000, `did not load within ${limitSec} s (the first run downloads it; check the internet connection and try again)`);
    try {
      return await engine;
    } catch (err) {
      engine = null;
      throw new Error(`Could not load the Kokoro voice model (${KOKORO_MODEL}): ${(err as Error).message}`);
    }
  };
  return {
    name: 'kokoro',
    quote(text) {
      return { chars: text.length, usd: 0 };
    },
    async synthesize(text, voice): Promise<Synthesis> {
      if (!(KOKORO_VOICES as readonly string[]).includes(voice)) {
        throw new Error(`Unknown Kokoro voice "${voice}". Use one of: ${KOKORO_VOICES.join(', ')}`);
      }
      const tts = await getEngine();
      const chunks: Float32Array[] = [];
      let rate = 24000;
      for await (const { audio } of tts.stream(text, { voice })) {
        if (chunks.length > 0) chunks.push(new Float32Array(Math.round(SENTENCE_GAP_SEC * audio.sampling_rate)));
        chunks.push(audio.audio);
        rate = audio.sampling_rate;
      }
      const total = chunks.reduce((n, c) => n + c.length, 0);
      const pcm = Buffer.alloc(total * 2);
      let o = 0;
      for (const c of chunks) {
        for (let i = 0; i < c.length; i++, o += 2) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, c[i])) * 32767), o);
      }
      return { pcm, sampleRate: rate };
    },
  };
}

export const kokoroProvider = createKokoroProvider();
