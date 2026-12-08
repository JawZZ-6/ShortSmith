import { z } from 'zod';
import { Ease } from '../scene/schema.ts';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a hex colour like "#1d2533"');

/**
 * A style preset (craft addendum §3): ~/shortsmith/styles/<name>.json. Every field has a default, so a style file only
 * says what makes it different. The defaults are the "natural" look (shortsmith's look before styles existed).
 */
export const StyleSchema = z.strictObject({
  name: z.string().optional(),
  description: z.string().default(''),
  /** Named colours for the look (props, overlays, backgrounds). */
  palette: z.record(z.string(), color).default({}),
  environment: z
    .strictObject({
      exposure: z.number().positive().default(1),
      /** Words to search Poly Haven HDRIs with ("golden hour", "overcast", "night city"). */
      hdriMood: z.string().default('daylight, partly cloudy'),
      background: color.optional(),
    })
    .prefault({}),
  toneMapping: z.enum(['ACES', 'AgX', 'Neutral', 'None']).default('ACES'),
  /** Lens range in vertical degrees; default for shots that give no fov. */
  fov: z
    .strictObject({ min: z.number().gt(1).lt(179).default(20), max: z.number().gt(1).lt(179).default(60), default: z.number().gt(1).lt(179).default(35) })
    .prefault({}),
  post: z
    .strictObject({
      bloom: z.number().min(0).default(0),
      grain: z.number().min(0).max(1).default(0),
      vignette: z.number().min(0).max(1).default(0),
      warmth: z.number().min(-1).max(1).default(0),
      saturation: z.number().min(0).max(2).default(1),
      contrast: z.number().min(0.5).max(1.5).default(1),
      /** Motion-blur shutter angle in degrees (0 = off, 180 = film). */
      shutter: z.number().min(0).max(360).default(0),
      motionBlurSamples: z.number().int().min(1).max(16).default(6),
    })
    .prefault({}),
  captions: z
    .strictObject({
      color: color.default('#FFFFFF'),
      highlight: color.default('#FFD400'),
      stroke: color.default('#000000'),
      placement: z.enum(['lower', 'center', 'upper']).default('lower'),
      size: z.number().min(0.5).max(1.6).default(1),
    })
    .prefault({}),
  graphics: z
    .strictObject({ color: color.default('#FFFFFF'), accent: color.default('#FFD400'), background: color.default('#111111') })
    .prefault({}),
  motion: z
    .strictObject({
      /** Ease for moves that give none (per-type defaults when absent). */
      defaultEase: Ease.optional(),
      /** Handheld camera sway for shots that give none (0-1). */
      handheld: z.number().min(0).max(1).default(0),
    })
    .prefault({}),
  /** Default sound-effect ids for the roles scene cues can name. */
  sfx: z
    .strictObject({ impact: z.string().optional(), whoosh: z.string().optional(), ambience: z.string().optional() })
    .prefault({}),
});
export type Style = z.infer<typeof StyleSchema>;
export type StyleInput = z.input<typeof StyleSchema>;
