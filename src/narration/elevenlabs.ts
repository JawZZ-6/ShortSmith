import { ELEVENLABS_USD_PER_1K_CHARS } from './prices.ts';
import type { CharTiming, Synthesis, TtsProvider } from './provider.ts';

/**
 * ElevenLabs text-to-speech with character timestamps (elevenlabs.io docs, checked 2026-12-08):
 * POST /v1/text-to-speech/{voice_id}/with-timestamps?output_format=pcm_24000, header xi-api-key,
 * body { text, model_id } → { audio_base64, alignment | null, normalized_alignment | null }.
 */
const API = 'https://api.elevenlabs.io/v1/text-to-speech';
const MODEL = 'eleven_multilingual_v2';
const SAMPLE_RATE = 24000;

interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

export interface ElevenLabsDeps {
  fetch?: typeof fetch;
  /** Backoff wait; injectable so tests don't sleep. */
  sleep?: (ms: number) => Promise<void>;
  model?: string;
}

function apiKey(): string {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) throw new Error('ELEVENLABS_API_KEY is not set. Add it to the shortsmith server env (see docs/codex-setup.md), or set SHORTSMITH_TTS=fake for a free test voice.');
  return key;
}

function toChars(a: Alignment | null | undefined): CharTiming[] | undefined {
  if (!a || !Array.isArray(a.characters) || a.characters.length === 0) return undefined;
  const n = a.characters.length;
  if (a.character_start_times_seconds?.length !== n || a.character_end_times_seconds?.length !== n) return undefined;
  return a.characters.map((char, i) => ({ char, start: a.character_start_times_seconds[i], end: a.character_end_times_seconds[i] }));
}

/** Removes the key from any text that could end up in an error message. */
function scrub(text: string, key: string): string {
  return key ? text.split(key).join('***') : text;
}

async function detail(res: Response, key: string): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown; message?: unknown };
    const d = body.detail as { message?: string } | string | undefined;
    const msg = typeof d === 'string' ? d : (d?.message ?? (typeof body.message === 'string' ? body.message : ''));
    return msg ? `: ${scrub(String(msg), key).slice(0, 300)}` : '';
  } catch {
    return '';
  }
}

export function createElevenLabsProvider(deps: ElevenLabsDeps = {}): TtsProvider {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const model = deps.model ?? MODEL;
  return {
    name: 'elevenlabs',
    quote(text) {
      const rate = ELEVENLABS_USD_PER_1K_CHARS[model];
      if (rate === undefined) throw new Error(`No price configured for ElevenLabs model "${model}"`);
      const usd = Math.round((text.length / 1000) * rate * 10000) / 10000;
      return { chars: text.length, usd };
    },
    async synthesize(text, voice): Promise<Synthesis> {
      const key = apiKey();
      const url = `${API}/${encodeURIComponent(voice)}/with-timestamps?output_format=pcm_${SAMPLE_RATE}`;
      const init: RequestInit = {
        method: 'POST',
        headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ text, model_id: model }),
      };
      let lastError = '';
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) await sleep(2000);
        let res: Response;
        try {
          res = await doFetch(url, init);
        } catch (err) {
          lastError = `could not reach ElevenLabs (${scrub((err as Error).message, key)})`;
          continue;
        }
        if (res.ok) {
          const body = (await res.json()) as { audio_base64?: string; alignment?: Alignment | null; normalized_alignment?: Alignment | null };
          if (typeof body.audio_base64 !== 'string' || body.audio_base64 === '') throw new Error('ElevenLabs returned no audio');
          const pcm = Buffer.from(body.audio_base64, 'base64');
          const chars = toChars(body.alignment) ?? toChars(body.normalized_alignment);
          return { pcm, sampleRate: SAMPLE_RATE, ...(chars ? { chars } : {}) };
        }
        const why = await detail(res, key);
        if (res.status === 401) throw new Error(`ElevenLabs rejected the API key (401)${why}. Check ELEVENLABS_API_KEY.`);
        if (res.status === 429) {
          lastError = `ElevenLabs rate limit or concurrency limit hit (429)${why}. Wait a minute and try again.`;
          continue;
        }
        if (res.status >= 500) {
          lastError = `ElevenLabs is having an outage (${res.status})${why}. Try again later.`;
          continue;
        }
        throw new Error(`ElevenLabs refused the request (${res.status})${why}`);
      }
      throw new Error(lastError);
    },
  };
}

export const elevenLabsProvider = createElevenLabsProvider();
