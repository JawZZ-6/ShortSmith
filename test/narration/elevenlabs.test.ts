import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElevenLabsProvider, elevenLabsProvider } from '../../src/narration/elevenlabs.ts';
import { getProvider } from '../../src/narration/config.ts';

const KEY = 'sk_test_secret_key_123';
const prevKey = process.env.ELEVENLABS_API_KEY;
const prevTts = process.env.SHORTSMITH_TTS;
beforeEach(() => {
  process.env.ELEVENLABS_API_KEY = KEY;
  delete process.env.SHORTSMITH_TTS;
});
afterEach(() => {
  if (prevKey === undefined) delete process.env.ELEVENLABS_API_KEY;
  else process.env.ELEVENLABS_API_KEY = prevKey;
  if (prevTts === undefined) delete process.env.SHORTSMITH_TTS;
  else process.env.SHORTSMITH_TTS = prevTts;
});

const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
const alignment = { characters: ['H', 'i'], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.2] };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function setup(responses: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error('no more mocked responses');
    return next;
  });
  const waits: number[] = [];
  const provider = createElevenLabsProvider({
    fetch: fetchMock as unknown as typeof fetch,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });
  return { provider, calls, waits };
}

describe('ElevenLabs provider', () => {
  it('posts to with-timestamps with pcm_24000, the xi-api-key header and the model', async () => {
    const { provider, calls } = setup([json(200, { audio_base64: pcm.toString('base64'), alignment, normalized_alignment: null })]);
    const out = await provider.synthesize('Hi', 'voice123');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice123/with-timestamps?output_format=pcm_24000');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>)['xi-api-key']).toBe(KEY);
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ text: 'Hi', model_id: 'eleven_multilingual_v2' });
    expect(out.pcm.equals(pcm)).toBe(true);
    expect(out.sampleRate).toBe(24000);
    expect(out.chars).toEqual([
      { char: 'H', start: 0, end: 0.1 },
      { char: 'i', start: 0.1, end: 0.2 },
    ]);
  });

  it('falls back to normalized_alignment, and returns no chars when both are null', async () => {
    const a = setup([json(200, { audio_base64: pcm.toString('base64'), alignment: null, normalized_alignment: alignment })]);
    expect((await a.provider.synthesize('Hi', 'v')).chars).toHaveLength(2);
    const b = setup([json(200, { audio_base64: pcm.toString('base64'), alignment: null, normalized_alignment: null })]);
    expect((await b.provider.synthesize('Hi', 'v')).chars).toBeUndefined();
  });

  it('401 → clear error, no retry, key never in the message', async () => {
    const { provider, calls } = setup([json(401, { detail: { status: 'invalid_api_key', message: `bad key ${KEY}` } })]);
    const err = await provider.synthesize('Hi', 'v').catch((e: Error) => e);
    expect((err as Error).message).toContain('ElevenLabs rejected the API key (401)');
    expect((err as Error).message).not.toContain(KEY);
    expect(calls).toHaveLength(1);
  });

  it('429 then 200 → one retry after a backoff', async () => {
    const { provider, calls, waits } = setup([
      json(429, { detail: 'busy' }),
      json(200, { audio_base64: pcm.toString('base64'), alignment, normalized_alignment: null }),
    ]);
    await provider.synthesize('Hi', 'v');
    expect(calls).toHaveLength(2);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThan(0);
  });

  it('429 twice → rate limit error', async () => {
    const { provider } = setup([json(429, {}), json(429, {})]);
    await expect(provider.synthesize('Hi', 'v')).rejects.toThrow(/rate limit/);
  });

  it('5xx twice → outage error; other 4xx → no retry', async () => {
    const a = setup([json(503, {}), json(502, {})]);
    await expect(a.provider.synthesize('Hi', 'v')).rejects.toThrow(/ElevenLabs.*(503|502)/);
    const b = setup([json(422, { detail: { message: 'text too long' } })]);
    await expect(b.provider.synthesize('Hi', 'v')).rejects.toThrow(/422/);
    expect(b.calls).toHaveLength(1);
  });

  it('a network failure is retried once and reported', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const p = createElevenLabsProvider({ fetch: fetchMock as unknown as typeof fetch, sleep: async () => {} });
    await expect(p.synthesize('Hi', 'v')).rejects.toThrow(/could not reach ElevenLabs/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('no key in env → error naming ELEVENLABS_API_KEY, and no request', async () => {
    delete process.env.ELEVENLABS_API_KEY;
    const { provider, calls } = setup([]);
    await expect(provider.synthesize('Hi', 'v')).rejects.toThrow(/ELEVENLABS_API_KEY/);
    expect(calls).toHaveLength(0);
  });

  it('quotes $0.08 per 1,000 characters for multilingual v2', () => {
    expect(elevenLabsProvider.quote('x'.repeat(1000), 'v')).toEqual({ chars: 1000, usd: 0.08 });
  });

  it('is the default English provider', () => {
    const p = getProvider('en');
    expect(p.provider.name).toBe('elevenlabs');
    expect(p.voice).toBeTruthy();
  });
});

describe.skipIf(!prevKey || process.env.SHORTSMITH_LIVE !== '1')('@live ElevenLabs', () => {
  it('synthesizes a short phrase with timings', async () => {
    process.env.ELEVENLABS_API_KEY = prevKey!;
    const out = await elevenLabsProvider.synthesize('Hello there.', getProvider('en').voice);
    expect(out.pcm.length).toBeGreaterThan(1000);
    expect(out.chars?.length).toBeGreaterThan(5);
  });
});
