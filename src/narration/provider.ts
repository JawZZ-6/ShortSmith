/** Timing of one character of the spoken text, in seconds from the start of the audio. */
export interface CharTiming {
  char: string;
  start: number;
  end: number;
}

export interface Synthesis {
  /** Mono signed 16-bit little-endian PCM. */
  pcm: Buffer;
  sampleRate: number;
  /** Per-character timings, when the provider returns usable ones. */
  chars?: CharTiming[];
}

/** A text-to-speech service (spec §6.8). One per provider; voices and models come from config. */
export interface TtsProvider {
  name: string;
  /** Estimated cost of synthesizing `text`, before anything is spent. */
  quote(text: string, voice: string): { chars: number; usd: number };
  synthesize(text: string, voice: string): Promise<Synthesis>;
}
