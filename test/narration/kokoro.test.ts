import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { transcribe } from '../../src/narration/align.ts';
import { getProvider } from '../../src/narration/config.ts';
import { KOKORO_DEFAULT_VOICE, createKokoroProvider, type KokoroEngine } from '../../src/narration/kokoro.ts';
import { wavHeader } from '../../src/narration/narrate.ts';

const prev = process.env.SHORTSMITH_TTS;
afterEach(() => {
  if (prev === undefined) delete process.env.SHORTSMITH_TTS;
  else process.env.SHORTSMITH_TTS = prev;
});

/** A stand-in engine: one chunk per sentence, `sec` seconds of a constant level each. */
function fakeEngine(sec = 0.5, rate = 24000) {
  const seen: { text: string; voice?: string }[] = [];
  let loads = 0;
  const engine: KokoroEngine = {
    async *stream(text, opts) {
      seen.push({ text, voice: opts?.voice });
      for (const _s of text.split(/(?<=[.!?])\s+/).filter(Boolean)) {
        yield { audio: { audio: new Float32Array(Math.round(sec * rate)).fill(0.5), sampling_rate: rate } };
      }
    },
  };
  const load = async () => {
    loads++;
    return engine;
  };
  return { load, seen, loads: () => loads };
}

describe('Kokoro TTS provider (free, local)', () => {
  it('quotes zero dollars', () => {
    const p = createKokoroProvider(fakeEngine().load);
    expect(p.name).toBe('kokoro');
    expect(p.quote('Hello there.', 'af_heart')).toEqual({ chars: 12, usd: 0 });
  });

  it('joins the sentence chunks with a short pause into 16-bit PCM, without character timings (the aligner adds words)', async () => {
    const e = fakeEngine(0.5);
    const p = createKokoroProvider(e.load);
    const out = await p.synthesize('One sentence. Two sentences.', 'bm_george');
    expect(out.sampleRate).toBe(24000);
    expect(out.chars).toBeUndefined();
    // 2 × 0.5 s of audio + one 0.15 s pause between them.
    expect(out.pcm.length).toBe(Math.round(1.15 * 24000) * 2);
    expect(out.pcm.readInt16LE(0)).toBe(Math.round(0.5 * 32767));
    expect(e.seen).toEqual([{ text: 'One sentence. Two sentences.', voice: 'bm_george' }]);
  });

  it('a model load that never finishes fails with a timeout instead of hanging', async () => {
    process.env.SHORTSMITH_KOKORO_LOAD_TIMEOUT_SEC = '0.05';
    try {
      const p = createKokoroProvider(() => new Promise<KokoroEngine>(() => {}));
      await expect(p.synthesize('A.', KOKORO_DEFAULT_VOICE)).rejects.toThrow(/did not load within 0.05 s/);
    } finally {
      delete process.env.SHORTSMITH_KOKORO_LOAD_TIMEOUT_SEC;
    }
  });

  it('loads the model once per provider', async () => {
    const e = fakeEngine();
    const p = createKokoroProvider(e.load);
    await p.synthesize('A.', KOKORO_DEFAULT_VOICE);
    await p.synthesize('B.', KOKORO_DEFAULT_VOICE);
    expect(e.loads()).toBe(1);
  });

  it('a failed model load is reported and retried on the next call', async () => {
    let n = 0;
    const p = createKokoroProvider(async () => {
      if (n++ === 0) throw new Error('network down');
      return fakeEngine().load();
    });
    await expect(p.synthesize('A.', KOKORO_DEFAULT_VOICE)).rejects.toThrow(/Kokoro voice model.*network down/);
    await expect(p.synthesize('A.', KOKORO_DEFAULT_VOICE)).resolves.toBeTruthy();
  });

  it('rejects an unknown voice with the list of voices', async () => {
    const p = createKokoroProvider(fakeEngine().load);
    await expect(p.synthesize('A.', 'JBFqnCBsd6RMkjVDRZzb')).rejects.toThrow(/Unknown Kokoro voice.*af_heart/);
  });

  it('SHORTSMITH_TTS=kokoro selects it with its default voice', () => {
    process.env.SHORTSMITH_TTS = 'kokoro';
    const p = getProvider('en');
    expect(p.provider.name).toBe('kokoro');
    expect(p.voice).toBe(KOKORO_DEFAULT_VOICE);
  });
});

describe.runIf(process.env.SHORTSMITH_SLOW === '1')('@slow real Kokoro model (downloads about 90 MB once)', () => {
  it('speaks a sentence', { timeout: 600_000 }, async () => {
    const p = createKokoroProvider();
    const out = await p.synthesize('A rubber duck can cross an ocean.', KOKORO_DEFAULT_VOICE);
    const sec = out.pcm.length / 2 / out.sampleRate;
    expect(sec).toBeGreaterThan(1);
    expect(sec).toBeLessThan(6);
    let peak = 0;
    for (let i = 0; i < out.pcm.length; i += 2) peak = Math.max(peak, Math.abs(out.pcm.readInt16LE(i)));
    expect(peak).toBeGreaterThan(1000);
  });

  it('is understood by the Whisper aligner in the same process (real speech, one shared transformers.js)', { timeout: 900_000 }, async () => {
    const p = createKokoroProvider();
    const out = await p.synthesize('A rubber duck can cross an ocean.', KOKORO_DEFAULT_VOICE);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kokoro-'));
    const wav = path.join(dir, 'k.wav');
    await fs.writeFile(wav, Buffer.concat([wavHeader(out.pcm.length, out.sampleRate), out.pcm]));
    const text = (await transcribe(wav)).toLowerCase();
    expect(text).toContain('rubber duck');
    expect(text).toContain('ocean');
    await fs.rm(dir, { recursive: true, force: true });
  });
});
