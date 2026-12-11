import { z } from 'zod';
import { KIT_TYPES } from '../kit/kinds.ts';
import { PhysicsSchema } from '../physics/schema.ts';

/** Scene file schema (spec §6.5). Units: metres, Y-up, -Z forward; times in seconds; angles in degrees. */

export const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
export type Vec3 = z.infer<typeof Vec3>;

const ASSET_REF = /^lib:[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const AssetRef = z.string().regex(ASSET_REF, 'must look like "lib:<asset-id>" (lowercase, digits, dashes)');

/** An object id, or a fixed point in world space. */
export const Target = z.union([z.string().min(1), Vec3]);
export type Target = z.infer<typeof Target>;

export const Ease = z.enum(['linear', 'in', 'out', 'inOut', 'backIn', 'backOut', 'backInOut', 'elasticOut', 'bounceOut', 'spring']);
export type Ease = z.infer<typeof Ease>;

const time = z.number().finite();
const nonNegTime = z.number().finite().min(0);
/** Animation principles on a move: a pull-back before it and an overshoot that settles after it (fractions of the move). */
const shape = {
  anticipation: z.number().min(0).max(0.5).optional(),
  overshoot: z.number().min(0).max(0.5).optional(),
};

export const MotionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('path'),
    points: z.array(Vec3).min(2, 'a path needs at least 2 points'),
    from: nonNegTime,
    to: nonNegTime,
    ease: Ease.default('linear'),
    ...shape,
    /** Turn to face along the path (yaw only; the model's -Z is its front). */
    orient: z.boolean().optional(),
    /** Degrees of rocking about the travel direction after the path ends (follow-through). */
    followThrough: z.number().min(0).max(45).optional(),
  }),
  z.strictObject({ type: z.literal('bob'), amplitude: z.number().finite(), period: z.number().positive() }),
  /** speed in radians per second. */
  z.strictObject({ type: z.literal('rotate'), axis: z.enum(['x', 'y', 'z']), speed: z.number().finite() }),
  z.strictObject({
    type: z.literal('scale'),
    from: z.number().finite(),
    to: z.number().finite(),
    start: nonNegTime,
    end: nonNegTime,
    ease: Ease.default('inOut'),
    ...shape,
  }),
  z.strictObject({
    type: z.literal('fade'),
    from: z.number().min(0).max(1),
    to: z.number().min(0).max(1),
    start: nonNegTime,
    end: nonNegTime,
    ease: Ease.default('linear'),
  }),
  z.strictObject({ type: z.literal('lookAt'), target: Target }),
  /** Secondary motion: a seeded, smooth rotation jiggle (degrees, Hz), optionally decaying (per second). */
  z.strictObject({
    type: z.literal('wobble'),
    amplitude: z.number().min(0).max(90),
    frequency: z.number().positive().max(20),
    axis: z.enum(['x', 'y', 'z', 'all']).default('all'),
    start: nonNegTime.default(0),
    end: nonNegTime.optional(),
    decay: z.number().min(0).default(0),
    seed: z.number().int().default(1),
  }),
  /** Volume-preserving squash at a time (impacts, landings), springing back with a stretch. */
  z.strictObject({
    type: z.literal('squash'),
    at: nonNegTime,
    amount: z.number().min(0).max(0.6),
    duration: z.number().positive().default(0.35),
  }),
]);
export type Motion = z.infer<typeof MotionSchema>;

const clipSegment = {
  clip: z.string().min(1),
  loop: z.boolean().default(true),
  speed: z.number().positive().max(10).default(1),
  matchSpeed: z.boolean().optional(),
};

const fov = z.number().gt(1).lt(179);

/**
 * How a shot takes over from the one before it (not allowed on the first shot). cut: instant (the default).
 * crossfade: the two shots blend over `duration` after the cut. dip: fades through `color` (default black) around the
 * cut. whip: a fast blurred pan out of the old shot and into the new one, in `direction`. zoom: the old shot rushes in
 * towards its target and the new one settles out of a tight zoom.
 */
export const TransitionSchema = z.strictObject({
  type: z.enum(['cut', 'crossfade', 'dip', 'whip', 'zoom']),
  duration: z.number().min(0.1).max(2).default(0.4),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a hex colour like "#000000"').optional(),
  direction: z.enum(['left', 'right', 'up', 'down']).default('right'),
});
export type Transition = z.infer<typeof TransitionSchema>;

const shotBase = {
  shot: z.string().min(1),
  from: time,
  to: time,
  /** Handheld sway, 0-1 (seeded by the shot id, so every render is the same). */
  handheld: z.number().min(0).max(1).optional(),
  transition: TransitionSchema.optional(),
};

export const CameraShotSchema = z.discriminatedUnion('type', [
  /**
   * A held shot. push: drift towards the lookAt point by this fraction of the distance over the shot, at a steady speed
   * (negative pulls back), so a held shot never looks frozen. 0.04-0.12 reads as calm.
   */
  z.strictObject({
    ...shotBase,
    type: z.literal('static'),
    position: Vec3,
    lookAt: Target,
    fov: fov.default(35),
    push: z.number().min(-0.5).max(0.5).optional(),
  }),
  /** Circles the target. speed: radians/second; angle: start angle in degrees (0 = on +Z side). */
  z.strictObject({
    ...shotBase,
    type: z.literal('orbit'),
    target: Target,
    distance: z.number().positive(),
    fov: fov.default(35),
    speed: z.number().finite().default(0),
    height: z.number().finite().default(0),
    angle: z.number().finite().default(0),
  }),
  z.strictObject({
    ...shotBase,
    type: z.literal('dolly'),
    fromPos: Vec3,
    toPos: Vec3,
    lookAt: Target,
    fov: fov.default(35),
    ease: Ease.default('inOut'),
  }),
  z.strictObject({ ...shotBase, type: z.literal('follow'), target: z.string().min(1), offset: Vec3, fov: fov.default(35) }),
  /**
   * The camera frames an object by itself (design 2026-12-10 quality gate §7): it fills `fill` of the frame's height (and
   * at most 90% of its width), seen from `angle` (degrees about Y, 0 = from +Z) and `elevation` degrees up, centred in the
   * frame, or in the free band above or below the captions when clearCaptions. push drifts in as on a static shot.
   */
  z.strictObject({
    ...shotBase,
    type: z.literal('frame'),
    object: z.string().min(1),
    fill: z.number().min(0.3).max(0.95).default(0.7),
    angle: z.number().finite().default(25),
    elevation: z.number().min(-60).max(80).default(12),
    clearCaptions: z.boolean().default(true),
    fov: fov.default(30),
    push: z.number().min(-0.5).max(0.5).optional(),
  }),
  z.strictObject({
    ...shotBase,
    type: z.literal('crane'),
    target: Target,
    fromHeight: z.number().finite(),
    toHeight: z.number().finite(),
    distance: z.number().positive(),
    fov: fov.default(35),
    ease: Ease.default('inOut'),
  }),
]);
export type CameraShot = z.infer<typeof CameraShotSchema>;

const revealColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a hex colour like "#1d2533"');
const revealBase = {
  /** The reveal eases in from start to end (equal times snap it on). */
  start: nonNegTime,
  end: nonNegTime,
  /** Optional: eases back out over this span. */
  out: z.strictObject({ start: nonNegTime, end: nonNegTime }).optional(),
  ease: Ease.default('inOut'),
};
const partList = z.array(z.string().min(1)).min(1);
/**
 * A look inside a machine (design 2026-12-10 §3). parts: node names of the object (kit part names such as "piston", or
 * a model's node names). cutaway removes the half of the parts facing `normal` (object space) beyond `depth` metres from
 * the origin and paints the cut faces capColor; ghost makes parts see-through with a soft edge; isolate dims everything
 * else; highlight makes parts glow.
 */
export const RevealSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('cutaway'),
      ...revealBase,
      /** Default: the machine's outer shells (crankcase, cylinder, head, cover). */
      parts: partList.optional(),
      normal: Vec3.default([0, 0, 1]),
      depth: z.number().default(0),
      /** Default: the style's palette "cut" colour, else #c9452e. */
      capColor: revealColor.optional(),
    }),
    z.strictObject({
      type: z.literal('ghost'),
      ...revealBase,
      parts: partList.optional(),
      opacity: z.number().min(0).max(1).default(0.12),
      edgeColor: revealColor.optional(),
    }),
    z.strictObject({ type: z.literal('isolate'), ...revealBase, parts: partList, dim: z.number().min(0).max(1).default(0.75) }),
    z.strictObject({
      type: z.literal('highlight'),
      ...revealBase,
      parts: partList,
      /** Default: the style's accent colour. */
      color: revealColor.optional(),
      /** Breathes at 1.5 Hz. */
      pulse: z.boolean().default(false),
    }),
  ])
  .refine((r) => r.end >= r.start, { message: 'must end at or after its start', path: ['end'] })
  .refine((r) => !r.out || (r.out.start >= r.end && r.out.end >= r.out.start), {
    message: 'out must start at or after the reveal ends, and end at or after it starts',
    path: ['out'],
  });
export type Reveal = z.infer<typeof RevealSchema>;

export const ObjectSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/, 'use letters, digits, "-" and "_"'),
  asset: AssetRef.optional(),
  custom: z.string().optional(),
  /**
   * A machine from the part kit, by type and parameters (design 2026-12-10 §1). Resolved at render time to the build on
   * this computer (built on demand). Its origin is the crank's main axis, crank axis +Z, cylinder +Y.
   */
  kit: z.strictObject({ type: z.enum(KIT_TYPES), params: z.record(z.string(), z.unknown()).optional() }).optional(),
  transform: z.strictObject({
    position: Vec3,
    /** Euler XYZ, degrees. */
    rotation: Vec3.optional(),
    scale: z.union([z.number().positive(), Vec3]).optional(),
  }),
  motion: z.array(MotionSchema).optional(),
  /**
   * A clip of the model (meta.animations). speed scales its time; matchSpeed ties it to the distance the object travels
   * along its path (needs the clip's strideM, e.g. a character's Walk or Run), so the feet don't slide. then: later clips,
   * each from its `at` time, with a 0.25 s crossfade.
   */
  animation: z
    .strictObject({
      ...clipSegment,
      then: z.array(z.strictObject({ ...clipSegment, at: nonNegTime })).optional(),
    })
    .optional(),
  /**
   * Holds: from `from` until `until` (or the end), this object rides on a node (bone or named part) of another object,
   * so a hand that grabs something really carries it. node: in the other object (default its origin). childNode: the
   * node of this object that sits on it (default this object's origin), e.g. a wrist hanging from a hand. offset (metres)
   * and rotation (degrees) shift it from the node. While held, this object's own motions are ignored.
   */
  attach: z
    .array(
      z.strictObject({
        to: z.string().min(1),
        node: z.string().min(1).optional(),
        childNode: z.string().min(1).optional(),
        from: nonNegTime,
        until: nonNegTime.optional(),
        offset: Vec3.optional(),
        rotation: Vec3.optional(),
      }),
    )
    .optional(),
  /**
   * Rides a J's-world bike (a canon bike asset with a rig) along a ground path at a speed that changes over time: the
   * wheels roll without slipping, it steers and leans into corners (from speed and curvature), and the fork dives when
   * it brakes. path: points on the ground (metres, at least 2). speed: { t (s), kmh } keys, linear between them.
   * maxLeanDeg caps the lean (default the bike's own). riderStyle is how J rides the corners: inline (body with the bike),
   * hangoff (body off the inside: the bike leans less for the same corner) or leanout (body upright, bike pushed down:
   * leans more); default the bike's own. Replaces the object's position and heading.
   * parked: true stands it on its kickstand (leaned onto it, nobody aboard) at the object's position, facing its
   * rotation's heading (or along a 2-point path); no speed, or only 0 km/h keys. Only bikes whose map has a kickstand.
   */
  bike: z
    .strictObject({
      path: z.array(Vec3).min(2, 'a bike path needs at least 2 points').optional(),
      speed: z
        .array(z.strictObject({ t: nonNegTime, kmh: z.number().min(0).max(350) }))
        .min(1, 'give at least one speed key')
        .refine((k) => k.every((x, i) => i === 0 || x.t > k[i - 1]!.t), 'speed keys need increasing t')
        .optional(),
      maxLeanDeg: z.number().min(0).max(65).optional(),
      riderStyle: z.enum(['inline', 'hangoff', 'leanout']).optional(),
      parked: z.boolean().optional(),
    })
    .superRefine((b, ctx) => {
      if (b.parked) {
        if (b.speed?.some((k) => k.kmh > 0)) ctx.addIssue({ code: 'custom', path: ['speed'], message: 'a parked bike does not move: leave out speed (or keep it at 0 km/h), or drop parked to ride it' });
        return;
      }
      if (!b.path) ctx.addIssue({ code: 'custom', path: ['path'], message: 'a riding bike needs a path (at least 2 points), or parked: true to stand it on its kickstand' });
      if (!b.speed) ctx.addIssue({ code: 'custom', path: ['speed'], message: 'a riding bike needs speed keys ({ t, kmh }), or parked: true' });
    })
    .optional(),
  /** Cutaways, ghosting, isolation and highlights of this object's parts, in order (later ones apply on top). */
  reveal: z.array(RevealSchema).optional(),
  /**
   * Why this object hangs in the air on purpose (an exploded view, a part lifted to show it), so the quality gate does not
   * report it as floating. Without it, anything more than 2 cm above what is under it fails the gate.
   */
  floats: z.string().min(3, 'say why it floats, e.g. "exploded view"').optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});
export type SceneObject = z.infer<typeof ObjectSchema>;
export type Attach = NonNullable<SceneObject['attach']>[number];

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a hex colour like "#1d2533"');
const projectFile = z.string().min(1);

/** Where an overlay sits: on an object (projected through the camera; offset in metres) or a screen point (0-1 fractions). */
export const AnchorSchema = z.union([
  /** node: a part inside the object (a kit part such as "piston", or a model's node), followed as it moves; offset is then in metres from that part. */
  z.strictObject({ object: z.string().min(1), node: z.string().min(1).optional(), offset: Vec3.optional() }),
  z.strictObject({ screen: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]) }),
]);
export type Anchor = z.infer<typeof AnchorSchema>;

const EventRef = z.string().regex(/^[A-Za-z0-9_-]+\.[a-z0-9-]+#[1-9][0-9]*$/, 'use "<mechanism id>.<event>#<n>", e.g. "engine.spark#2"');

const overlayBase = {
  start: nonNegTime,
  end: nonNegTime,
  /** Moves the overlay to start at a mechanism event (keeping its length end − start), e.g. "engine.spark#2". */
  atEvent: EventRef.optional(),
  exit: z.enum(['fade', 'pop', 'none']).default('fade'),
  /** Colours default to the style's graphics colours. */
  color: color.optional(),
  accent: color.optional(),
  background: color.optional(),
  /** Size multiplier (1 = default). */
  size: z.number().positive().max(3).default(1),
};
const enterKinds = z.enum(['pop', 'fade', 'slide', 'draw', 'type', 'none']);

/** On-screen graphics drawn over the 3D frame (craft addendum §9). */
export const OverlaySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string().min(1).max(80), anchor: AnchorSchema, ...overlayBase, enter: enterKinds.default('pop') }),
  /** A callout box above an object with a leader line down to it. */
  z.strictObject({
    type: z.literal('label'),
    text: z.string().min(1).max(60),
    anchor: AnchorSchema,
    /** Box offset from the anchor point, in fractions of the frame (default: above it). */
    shift: z.tuple([z.number(), z.number()]).default([0, -0.12]),
    ...overlayBase,
    enter: enterKinds.default('pop'),
  }),
  z.strictObject({ type: z.literal('arrow'), from: AnchorSchema, to: AnchorSchema, ...overlayBase, enter: enterKinds.default('draw') }),
  /** A number that counts from → to between start and countEnd (default: 60% of the way to end). */
  z.strictObject({
    type: z.literal('counter'),
    from: z.number().finite(),
    to: z.number().finite(),
    decimals: z.number().int().min(0).max(4).default(0),
    prefix: z.string().max(8).default(''),
    suffix: z.string().max(12).default(''),
    countEnd: nonNegTime.optional(),
    ease: Ease.default('out'),
    anchor: AnchorSchema,
    ...overlayBase,
    enter: enterKinds.default('pop'),
  }),
  /** A highlight ring drawn around a point; radius is a fraction of the frame width. */
  z.strictObject({
    type: z.literal('circle'),
    anchor: AnchorSchema,
    radius: z.number().positive().max(0.5).default(0.12),
    ...overlayBase,
    enter: enterKinds.default('draw'),
  }),
]);
export type Overlay = z.infer<typeof OverlaySchema>;

/** A sound effect at a time or at the start of a shot. sound: an sfx id, or a role (impact, whoosh, ambience) the style resolves. */
export const SfxCueSchema = z
  .strictObject({
    sound: z.string().min(1),
    at: nonNegTime.optional(),
    atShot: z.string().min(1).optional(),
    /** At a mechanism event, e.g. "engine.spark#2" (the second spark). */
    atEvent: EventRef.optional(),
    gain: z.number().max(12).default(-6),
    /** Seconds added to the cue time (negative to lead a cut slightly). */
    offset: z.number().finite().default(0),
  })
  .refine((c) => [c.at, c.atShot, c.atEvent].filter((x) => x !== undefined).length === 1, {
    message: 'give exactly one of "at" (seconds), "atShot" (a shot id) or "atEvent" (a mechanism event)',
  });
export type SfxCue = z.infer<typeof SfxCueSchema>;

/**
 * Lights that cast shadows (Blender quality design §1, folded into design 2026-12-10 §7). key: a sun-style light from
 * `direction` (pointing from the light into the scene) that casts soft shadows; softness 0-1 blurs them. rim: a
 * shadowless back light that outlines shapes. ground: where an invisible shadow catcher sits when the scene has no
 * ground of its own (shadow 0-1 is how dark the shadows are); null turns it off.
 */
export const LightsSchema = z.strictObject({
  key: z
    .strictObject({ direction: Vec3, color: color.default('#ffffff'), intensity: z.number().min(0).max(20).default(2.5), softness: z.number().min(0).max(1).default(0.3) })
    .optional(),
  rim: z.strictObject({ direction: Vec3, color: color.default('#ffffff'), intensity: z.number().min(0).max(20).default(1) }).optional(),
  ground: z.strictObject({ y: z.number().finite().default(0), shadow: z.number().min(0).max(1).default(0.5) }).nullable().optional(),
});
export type Lights = z.infer<typeof LightsSchema>;

const RpmKeySchema = z.strictObject({ at: nonNegTime, rpm: z.number().finite().min(0, 'rpm cannot be negative (the crank never runs backwards)') });

/**
 * A drive train (design 2026-12-10 §2): the crank of a kit object turns by these rpm keys (linear between keys, held
 * before the first and after the last) and every linked part follows. realRpm: what the real engine would be doing, for
 * the slow-motion badge and the sound. phaseDeg: the crank angle at t = 0 (0 = TDC at the start of the intake stroke).
 */
export const MechanismCueSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/, 'use letters, digits, "-" and "_"'),
  object: z.string().min(1),
  crank: z.strictObject({
    rpm: z
      .array(RpmKeySchema)
      .min(1)
      .refine((ks) => ks.every((k, i) => i === 0 || k.at > ks[i - 1].at), { message: 'rpm keys must be in time order (each "at" later than the one before)' }),
    realRpm: z.number().positive().optional(),
  }),
  phaseDeg: z.number().finite().default(0),
});
export type MechanismCue = z.infer<typeof MechanismCueSchema>;

export const SceneSchema = z.strictObject({
  version: z.literal(1),
  format: z.strictObject({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().int().positive().max(120),
    duration: z.number().positive(),
  }),
  environment: z
    .strictObject({
      hdri: AssetRef.optional(),
      exposure: z.number().positive().default(1),
      /** How strongly the environment (HDRI or the default studio room) lights the scene, 0-2; the lights and the exposure are separate. */
      intensity: z.number().min(0).max(2).optional(),
      /** Background colour when there is no HDRI, or to hide the HDRI backdrop. */
      background: color.optional(),
      /** Rotate the HDRI around Y, degrees. */
      rotation: z.number().finite().default(0),
      fog: z.strictObject({ color, near: z.number().min(0), far: z.number().positive() }).nullable().optional(),
    })
    .default({ exposure: 1, rotation: 0 }),
  lights: LightsSchema.optional(),
  objects: z.array(ObjectSchema),
  mechanisms: z.array(MechanismCueSchema).optional(),
  camera: z.array(CameraShotSchema).min(1, 'the scene needs at least one camera shot'),
  post: z
    .strictObject({
      bloom: z.number().min(0).optional(),
      toneMapping: z.enum(['ACES', 'AgX', 'Neutral', 'None']).default('ACES'),
      /** Film grain, 0-1 (seeded per frame). */
      grain: z.number().min(0).max(1).optional(),
      /** Darkened corners, 0-1. */
      vignette: z.number().min(0).max(1).optional(),
      /** Colour grade: warmth -1 (cool) to 1 (warm), saturation and contrast around 1. */
      warmth: z.number().min(-1).max(1).optional(),
      saturation: z.number().min(0).max(2).optional(),
      contrast: z.number().min(0.5).max(1.5).optional(),
      /** Motion-blur shutter angle in degrees (0 = off, 180 = film look). */
      shutter: z.number().min(0).max(360).optional(),
      /** Sub-frame samples averaged for motion blur. */
      motionBlurSamples: z.number().int().min(1).max(16).optional(),
      /** Ambient occlusion 0-1: parts darken where they meet and in crevices (skipped in drafts). */
      ao: z.number().min(0).max(1).optional(),
      dof: z
        .strictObject({
          /** An object id, or focus keys: at each key's time focus eases to its target over `pull` seconds (a focus pull). */
          focus: z.union([
            z.string().min(1),
            z.array(z.strictObject({ at: nonNegTime, target: Target, pull: z.number().positive().default(0.6) })).min(1),
          ]),
          aperture: z.number().positive().default(0.002),
          maxblur: z.number().positive().default(0.01),
        })
        .optional(),
    })
    .optional(),
  overlays: z.array(OverlaySchema).optional(),
  /** Rigid-body simulation, baked to physics.json (craft addendum §1). */
  physics: PhysicsSchema.optional(),
  captions: z
    .strictObject({
      style: z.literal('bold-center'),
      source: projectFile,
      color: color.optional(),
      highlight: color.optional(),
      stroke: color.optional(),
      placement: z.enum(['lower', 'center', 'upper']).optional(),
      size: z.number().min(0.5).max(1.6).optional(),
    })
    .optional(),
  audio: z
    .strictObject({
      narration: projectFile.optional(),
      music: z.strictObject({ file: projectFile, gain: z.number().max(0).default(-18) }).optional(),
      /** One-shot sound effects (craft addendum §7). */
      sfx: z.array(SfxCueSchema).optional(),
      /** A looped ambience bed under everything. */
      ambience: z.strictObject({ sound: z.string().min(1), gain: z.number().max(12).default(-24) }).optional(),
      /** Automatic impact sounds from the baked physics contacts. */
      impacts: z
        .strictObject({
          sound: z.string().min(1).optional(),
          /** Contacts slower than this (m/s) make no sound; volume rises from -18 dB here to 0 dB at 10×. */
          minSpeed: z.number().positive().default(0.5),
          gain: z.number().max(12).default(0),
          maxCues: z.number().int().min(1).max(200).default(24),
        })
        .optional(),
    })
    .optional(),
});
export type Scene = z.infer<typeof SceneSchema>;
/** What a scene author writes (defaults not yet applied). */
export type SceneInput = z.input<typeof SceneSchema>;

/** Strips "lib:" from an asset ref. */
export function assetIdOf(ref: string): string {
  return ref.startsWith('lib:') ? ref.slice(4) : ref;
}

export interface Word {
  text: string;
  start: number;
  end: number;
}
export const WordsSchema = z.array(z.strictObject({ text: z.string(), start: z.number().min(0), end: z.number().min(0) }));

/** audio/words.json: the narration object ({ language, provider, voice, words }) or a bare array of words. */
export const WordsFileSchema = z.union([WordsSchema, z.looseObject({ words: WordsSchema })]);

/** The words of a parsed words.json, in either format. */
export function parseWordsFile(json: unknown): Word[] {
  const parsed = WordsFileSchema.parse(json);
  return Array.isArray(parsed) ? parsed : parsed.words;
}
