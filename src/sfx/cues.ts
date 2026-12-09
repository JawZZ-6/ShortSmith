import type { PhysicsBake } from '../physics/track.ts';
import type { Scene } from '../scene/schema.ts';
import type { Style } from '../style/schema.ts';

/** Sound roles a scene can name instead of an id; the project's style picks the actual sound. */
export const ROLES = ['impact', 'whoosh', 'ambience'] as const;
export type Role = (typeof ROLES)[number];

/** Used when there is no style, or the style leaves a role unset. */
export const DEFAULT_ROLE_SOUND: Record<Role, string> = { impact: 'impact-wood', whoosh: 'whoosh-soft', ambience: 'ambience-room' };

export function resolveSound(sound: string, style: Style | null | undefined): string {
  if ((ROLES as readonly string[]).includes(sound)) return style?.sfx?.[sound as Role] ?? DEFAULT_ROLE_SOUND[sound as Role];
  return sound;
}

export interface Cue {
  sound: string;
  at: number;
  gainDb: number;
}

export interface SfxPlan {
  cues: Cue[];
  ambience?: { sound: string; gainDb: number };
}

/** Contacts of the same pair closer than this merge into one sound. */
const MERGE_SEC = 0.12;

/** Impact volume: -18 dB at minSpeed rising with log10(speed / minSpeed) to 0 dB at 10× minSpeed, plus the gain. */
export function impactGain(speed: number, minSpeed: number, gain: number): number {
  const db = -18 + 18 * Math.log10(speed / minSpeed);
  return Math.min(0, Math.max(-18, db)) + gain;
}

/**
 * Every sound of the video, resolved to sound ids with absolute times and gains: the scene's sfx cues
 * (atShot → the shot's start, plus offset), automatic impacts from the physics contacts, and the ambience bed.
 */
export function planCues(scene: Scene, physics: PhysicsBake | null | undefined, style: Style | null | undefined): SfxPlan {
  const audio = scene.audio ?? {};
  const cues: Cue[] = [];
  for (const c of audio.sfx ?? []) {
    const base = c.at ?? scene.camera.find((s) => s.shot === c.atShot)?.from ?? 0;
    cues.push({ sound: resolveSound(c.sound, style), at: Math.max(0, round(base + c.offset)), gainDb: c.gain });
  }
  if (audio.impacts && physics) {
    const { minSpeed, gain, maxCues } = audio.impacts;
    const sound = resolveSound(audio.impacts.sound ?? 'impact', style);
    const merged: { t: number; speed: number; key: string }[] = [];
    for (const c of [...physics.contacts].sort((x, y) => x.t - y.t)) {
      const key = [c.a, c.b].sort().join('|');
      const prev = merged.findLast((m) => m.key === key);
      if (prev && c.t - prev.t < MERGE_SEC) prev.speed = Math.max(prev.speed, c.speed);
      else merged.push({ t: c.t, speed: c.speed, key });
    }
    merged
      .filter((m) => m.speed >= minSpeed)
      .sort((x, y) => y.speed - x.speed || x.t - y.t)
      .slice(0, maxCues)
      .forEach((m) => cues.push({ sound, at: round(m.t), gainDb: round(impactGain(m.speed, minSpeed, gain)) }));
  }
  cues.sort((x, y) => x.at - y.at || x.sound.localeCompare(y.sound));
  return {
    cues,
    ...(audio.ambience ? { ambience: { sound: resolveSound(audio.ambience.sound, style), gainDb: audio.ambience.gain } } : {}),
  };
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
