import { elevenLabsProvider } from './elevenlabs.ts';
import { fakeProvider } from './fake.ts';
import type { TtsProvider } from './provider.ts';

export { ELEVENLABS_USD_PER_1K_CHARS } from './prices.ts';

export interface VoiceConfig {
  provider: string;
  /** Provider voice id. */
  voice: string;
  /** Provider model id. */
  model: string;
}

/**
 * Per-language TTS provider and voice (spec §6.8). MVP: English via ElevenLabs.
 * "JBFqnCBsd6RMkjVDRZzb" is ElevenLabs' premade voice "George" (a warm narrator voice).
 */
export const LANGUAGE_VOICES: Record<string, VoiceConfig> = {
  en: { provider: 'elevenlabs', voice: 'JBFqnCBsd6RMkjVDRZzb', model: 'eleven_multilingual_v2' },
};

const PROVIDERS: Record<string, TtsProvider> = {
  elevenlabs: elevenLabsProvider,
  fake: fakeProvider,
};

/** The provider and default voice for a language. Env SHORTSMITH_TTS=fake forces the offline fake provider. */
export function getProvider(language: string): { provider: TtsProvider; voice: string; model: string } {
  const cfg = LANGUAGE_VOICES[language];
  if (!cfg) throw new Error(`No narration voice is configured for language "${language}" (configured: ${Object.keys(LANGUAGE_VOICES).join(', ')})`);
  const forced = process.env.SHORTSMITH_TTS?.trim();
  if (forced) {
    const p = PROVIDERS[forced];
    if (!p) throw new Error(`SHORTSMITH_TTS="${forced}" is not a known provider (${Object.keys(PROVIDERS).join(', ')})`);
    return { provider: p, voice: forced === cfg.provider ? cfg.voice : 'fake', model: cfg.model };
  }
  const p = PROVIDERS[cfg.provider];
  if (!p) throw new Error(`Unknown TTS provider "${cfg.provider}" for language "${language}"`);
  return { provider: p, voice: cfg.voice, model: cfg.model };
}
