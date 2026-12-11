import { z } from 'zod';
import { Ease, LightsSchema } from '../scene/schema.ts';
import { BackdropParams, GroundParams, SweepParams } from '../scene/effects.ts';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a hex colour like "#1d2533"');

/** Params for a built-in effect, checked against its schema but stored as written (no defaults filled in). */
function effectParams(schema: z.ZodType, name: string) {
  return z.record(z.string(), z.unknown()).superRefine((v, ctx) => {
    const r = schema.safeParse(v);
    if (!r.success) {
      for (const i of r.error.issues) ctx.addIssue({ code: 'custom', message: `${name} ${i.path.join('.') || 'params'}: ${i.message}` });
    }
  });
}

/** The look every model of a video must share. */
export const Fidelity = z.enum(['photoreal', 'stylized', 'any']);
export type Fidelity = z.infer<typeof Fidelity>;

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
      /** Environment light strength (environment.intensity) for every scene; a dark studio look lowers it. */
      intensity: z.number().min(0).max(2).default(1),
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
      /** Ambient occlusion strength 0-1 (crevices darken); 0 = off. */
      ao: z.number().min(0).max(1).default(0),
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
  /** Default lights (key, rim, ground shadow) for scenes that set none. */
  lights: LightsSchema.optional(),
  /** Default sound-effect ids for the roles scene cues can name. */
  sfx: z
    .strictObject({ impact: z.string().optional(), whoosh: z.string().optional(), ambience: z.string().optional() })
    .prefault({}),
  /**
   * Art direction for the models (enforced by the asset tools): what every model in a video of this look must be. The
   * server refuses off-look sources and prompts at the plan, and warns about off-look models in the scene.
   */
  art: z
    .strictObject({
      /**
       * photoreal: scanned, generated-realistic or textured real-world models only (no low-poly, no stylized builder
       * characters; code-built shapes only as scenery). stylized: artist low-poly / cartoon models and crafted shapes,
       * no photo scans. any: no fixed look, but one look per video.
       */
      fidelity: Fidelity.default('any'),
      /** What the models must look like (shape, detail, finish). */
      models: z.string().default(''),
      /** Surfaces: textures, roughness, wear. */
      materials: z.string().default(''),
      /** People and creatures: where they may come from. */
      characters: z.string().default(''),
      /** A text-to-3D prompt must contain at least one of these words (empty: no rule). */
      promptMust: z.array(z.string().min(1)).default([]),
      /** A text-to-3D prompt must contain none of these words. */
      promptAvoid: z.array(z.string().min(1)).default([]),
      /** The focal model of a shot needs at least this many triangles (default: the server's general hero rule). */
      heroMinTriangles: z.number().int().min(0).optional(),
      /** The focal model of a shot must have textures (colour, normal or roughness maps), not flat colours. */
      heroNeedsTextures: z.boolean().default(false),
    })
    .prefault({}),
  /** How the world of the video is built: the storyboard and the scene follow these. */
  scenery: z
    .strictObject({
      /** Where the light comes from (the HDRI is the light: its time of day, direction, exposure). */
      lighting: z.string().default(''),
      /** The sky or backdrop. */
      sky: z.string().default(''),
      /** What the objects stand on. */
      ground: z.string().default(''),
      /** How a set is dressed: supporting objects, scale, density. */
      set: z.string().default(''),
      /** Fog, haze, depth of field. */
      atmosphere: z.string().default(''),
      /** Camera placement, lenses and moves. */
      framing: z.string().default(''),
      /**
       * The look's built-in world pieces, as params for the scene's world objects: backdrop (sky dome), sweep (studio
       * cyclorama) and ground. The scene author copies them; validation suggests the backdrop for a shot with no world.
       */
      world: z
        .strictObject({
          backdrop: effectParams(BackdropParams, 'backdrop').optional(),
          sweep: effectParams(SweepParams, 'sweep').optional(),
          ground: effectParams(GroundParams, 'ground').optional(),
        })
        .prefault({}),
      /** Every scene must light with an HDRI sky (no flat background colour hiding it). */
      requireHdri: z.boolean().default(false),
      /** Words that do not belong in this look's shots (warned at the storyboard). */
      avoid: z.array(z.string().min(1)).default([]),
    })
    .prefault({}),
  /** Hard rules of the look, shown at every step from the storyboard on. */
  rules: z.array(z.string().min(1)).default([]),
});
export type Style = z.infer<typeof StyleSchema>;
export type StyleInput = z.input<typeof StyleSchema>;
