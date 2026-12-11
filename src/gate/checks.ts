/**
 * The measured checks (design 2026-12-10 quality gate §1): FrameStats in, pass/fail checks out, each failure with a
 * plain message that says what to change. Craft checks for every video; surface and detail only for real videos.
 */
import { VOID_SHARE } from '../render/frame-check.ts';
import type { FrameStats, ObjectStats } from './types.ts';

export type CheckName = 'fill' | 'floating' | 'contrast' | 'captions' | 'void' | 'surface' | 'detail';

export interface Check {
  name: CheckName;
  pass: boolean;
  value: number;
  limit: number;
  object?: string;
  message?: string;
}

export interface FrameReport {
  time: number;
  file: string;
  sha256: string;
  checks: Check[];
  pass: boolean;
}

export const THRESHOLDS = {
  /** Subjects must cover at least this share of the frame… */
  fillShare: 0.25,
  /** …and stand at least this share of its height. */
  fillHeight: 0.4,
  /**
   * A subject standing this tall passes with tallShare of the area instead: a frame shot above lower captions gets about
   * 57% of the height and 21-24% of the area on the kit engine, 17-19% with its casing cut away (measured 2026-12-11),
   * while the failed draft's frames stood about 40% tall.
   */
  tallHeight: 0.5,
  tallShare: 0.15,
  floatGapM: 0.02,
  /** Subject vs background mean luma. */
  contrast: 0.12,
  /** The hero's own 5th-95th percentile luma spread. */
  tonalRange: 0.25,
  captionOverlap: 0.15,
  /**
   * Mean |Laplacian| of luma inside the hero. Measured 2026-12-11 at 1080x1920: the hand-built carburettor of the failed
   * carb-vs-EFI draft 0.015-0.022, the untextured kit engine 0.014-0.027 (both flat, both fail); the EFI models 0.036-0.062;
   * the kit engine with its CC0 textures (part B, 2026-12-11) 0.029 closed and wide, 0.035-0.053 cut open and close.
   */
  surfaceDetail: 0.03,
  /**
   * A hero filling the whole frame needs this many triangles; less of the frame, proportionally fewer. The kit's draft
   * engine (36k) passes up to 45% of the frame; the draft's carburettor (32k) fails at 51%.
   */
  trianglesPerShare: 80_000,
  /** The detail-for-distance check applies once the hero covers more than this share of the frame. */
  closeUpShare: 0.3,
};

const pct = (n: number) => `${Math.round(n * 100)}%`;

function heroOf(stats: FrameStats, heroId?: string): ObjectStats | undefined {
  const named = heroId ? stats.subjects.find((s) => s.id === heroId) : undefined;
  return named ?? [...stats.subjects].sort((a, b) => b.share - a.share)[0];
}

function fill(stats: FrameStats, hero: ObjectStats | undefined, hasSubjects: boolean): Check {
  const limit = THRESHOLDS.fillShare;
  if (!hero && hasSubjects) {
    return {
      name: 'fill',
      pass: false,
      value: 0,
      limit,
      message: "none of the video's subjects is on screen: aim the camera at what this moment is about, or use a \"frame\" shot",
    };
  }
  if (!hero) return { name: 'fill', pass: true, value: 0, limit, message: 'no subject' };
  const top = Math.min(...stats.subjects.map((s) => s.box[1]));
  const bottom = Math.max(...stats.subjects.map((s) => s.box[3]));
  const height = bottom - top;
  const share = stats.subjectShare;
  // The tall rule is for one subject standing tall (a frame shot above the captions), not small parts spread out.
  const heroHeight = hero.box[3] - hero.box[1];
  const pass = (share >= limit && height >= THRESHOLDS.fillHeight) || (heroHeight >= THRESHOLDS.tallHeight && share >= THRESHOLDS.tallShare);
  const check: Check = { name: 'fill', pass, value: share, limit, object: hero.id };
  if (!pass) {
    const what = stats.subjects.length > 1 ? `the subjects cover ${pct(share)} of the frame ("${hero.id}" ${pct(hero.share)})` : `"${hero.id}" covers ${pct(share)} of the frame`;
    check.message =
      `${what} and stand ${pct(height)} of the frame's height: move the camera closer, use a "frame" shot, or make the subject ` +
      `bigger, until subjects cover at least ${pct(limit)} of the frame and ${pct(THRESHOLDS.fillHeight)} of its height`;
  }
  return check;
}

function floating(s: ObjectStats): Check {
  const limit = THRESHOLDS.floatGapM;
  if (s.bottomGapM === null) return { name: 'floating', pass: true, value: 0, limit, object: s.id, message: 'held, simulated, flying or floats on purpose' };
  const pass = s.bottomGapM <= limit;
  return {
    name: 'floating',
    pass,
    value: s.bottomGapM,
    limit,
    object: s.id,
    ...(pass
      ? {}
      : { message: `"${s.id}" hangs ${Math.round(s.bottomGapM * 100)} cm above what is under it: rest it on something, attach it, or give it floats with a reason` }),
  };
}

function contrast(stats: FrameStats, hero: ObjectStats): Check[] {
  const bg = stats.background.lumMean;
  const diff = Math.abs(hero.lumMean - bg);
  const pass = diff >= THRESHOLDS.contrast;
  const tone = hero.lumMean > 0.7 && bg > 0.7 ? 'white on white' : hero.lumMean < 0.3 && bg < 0.3 ? 'dark on dark' : 'the subject blends into the background';
  const range = hero.lumP95 - hero.lumP05;
  const rangePass = range >= THRESHOLDS.tonalRange;
  return [
    {
      name: 'contrast',
      pass,
      value: diff,
      limit: THRESHOLDS.contrast,
      object: hero.id,
      ...(pass
        ? {}
        : {
            message:
              `${tone} ("${hero.id}" ${pct(hero.lumMean)} bright, background ${pct(bg)}): darken the backdrop or the world, or light ` +
              'the subject with a key and a rim so it separates',
          }),
    },
    {
      name: 'contrast',
      pass: rangePass,
      value: range,
      limit: THRESHOLDS.tonalRange,
      object: hero.id,
      ...(rangePass
        ? {}
        : {
            message:
              `"${hero.id}" has a flat tonal range (${pct(range)} between its darkest and brightest parts): use a harder key light ` +
              'from the side, a darker fill side, and materials with real light and dark areas',
          }),
    },
  ];
}

function captions(stats: FrameStats): Check {
  const limit = THRESHOLDS.captionOverlap;
  const pass = !stats.captionBox || stats.captionOverlap <= limit;
  return {
    name: 'captions',
    pass,
    value: stats.captionOverlap,
    limit,
    ...(pass
      ? {}
      : {
          message:
            `the subject is under ${pct(stats.captionOverlap)} of the caption box: lift or lower the subject in the frame (a "frame" ` +
            'shot with clearCaptions), or move the captions (captions.placement)',
        }),
  };
}

function voidCheck(blackShare: number): Check {
  const pass = blackShare <= VOID_SHARE;
  return {
    name: 'void',
    pass,
    value: blackShare,
    limit: VOID_SHARE,
    ...(pass ? {} : { message: `the frame is ${pct(blackShare)} black: give the shot a world (an HDRI, or the style's backdrop with a ground or sweep)` }),
  };
}

function surface(hero: ObjectStats): Check {
  const limit = THRESHOLDS.surfaceDetail;
  const pass = hero.detail >= limit;
  return {
    name: 'surface',
    pass,
    value: hero.detail,
    limit,
    object: hero.id,
    ...(pass
      ? {}
      : {
          message: hero.textured
            ? `"${hero.id}" is textured, but its surfaces still read smooth and flat from here: move closer, open it with a cutaway, ` +
              'or use a harder side light so the casting grain and machining marks show (the draft kit engine\'s closed wide ' +
              'shots stay flat until its detailed build)'
            : `"${hero.id}" has flat, single-colour surfaces (toy-like): use the kit part or a textured model, with real materials ` +
              '(casting grain, machining marks, wear)',
        }),
  };
}

function detail(hero: ObjectStats): Check {
  const need = Math.round(THRESHOLDS.trianglesPerShare * hero.share);
  const close = hero.share > THRESHOLDS.closeUpShare;
  const pass = !close || (hero.textured && hero.triangles >= need);
  let message: string | undefined;
  if (!pass) {
    message = !hero.textured
      ? `"${hero.id}" is an untextured close-up (${pct(hero.share)} of the frame, no texture maps): use a textured model or the kit's detailed build, or pull the camera back`
      : `"${hero.id}" is too coarse for a close-up (${hero.triangles} triangles where ${need} are needed at ${pct(hero.share)} of the frame): use a more detailed model, or pull the camera back`;
  }
  return { name: 'detail', pass, value: hero.triangles, limit: close ? need : 0, object: hero.id, ...(message ? { message } : {}) };
}

/**
 * Checks one measured frame. heroId: the subject the shot is about (default: the biggest on screen). hasSubjects: the
 * video has subjects, so a frame showing none of them fails fill.
 */
export function frameChecks(stats: FrameStats, opts: { real: boolean; blackShare: number; heroId?: string; hasSubjects?: boolean }): Check[] {
  const hero = heroOf(stats, opts.heroId);
  const checks: Check[] = [fill(stats, hero, opts.hasSubjects ?? false), ...stats.subjects.map(floating)];
  if (hero) checks.push(...contrast(stats, hero));
  checks.push(captions(stats), voidCheck(opts.blackShare));
  if (opts.real && hero) checks.push(surface(hero), detail(hero));
  return checks;
}
