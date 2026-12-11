import type { ValidationError } from '../scene/validate.ts';
import type { Style } from './schema.ts';

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const EASED = new Set(['path', 'scale', 'fade']);

/**
 * Scene inherits the project style (craft addendum §3): fills, in a copy of the raw scene JSON, every field the
 * author left out; never changes a field the author set (zeros included). Off-style explicit choices become warnings.
 */
export function applyStyle(raw: unknown, style: Style): { scene: unknown; warnings: ValidationError[] } {
  const warnings: ValidationError[] = [];
  if (!isObj(raw)) return { scene: raw, warnings };
  const scene = structuredClone(raw) as Json;
  const fill = (o: Json, key: string, value: unknown) => {
    if (o[key] === undefined && value !== undefined) o[key] = value;
  };
  const sub = (o: Json, key: string): Json => {
    if (!isObj(o[key])) o[key] = {};
    return o[key] as Json;
  };

  // Lights
  if (style.lights) fill(scene, 'lights', structuredClone(style.lights));

  // Environment
  const env = sub(scene, 'environment');
  if (typeof env.exposure === 'number') {
    const ratio = env.exposure / style.environment.exposure;
    if (ratio > 1.4 || ratio < 0.6) {
      warnings.push({ path: 'environment.exposure', message: `exposure ${env.exposure} is far from the style's ${style.environment.exposure}` });
    }
  }
  fill(env, 'exposure', style.environment.exposure);
  if (style.environment.intensity !== 1) fill(env, 'intensity', style.environment.intensity);
  if (style.scenery.requireHdri) {
    const why = `the "${style.name ?? 'project'}" look lights every scene with a real HDRI sky${style.scenery.sky ? ` (${style.scenery.sky})` : ''}`;
    if (env.hdri === undefined) warnings.push({ path: 'environment.hdri', message: `no HDRI: ${why}` });
    else if (env.background !== undefined) warnings.push({ path: 'environment.background', message: `a flat background colour hides the HDRI: ${why}` });
  }

  // Post
  const hadPost = isObj(scene.post);
  const post = sub(scene, 'post');
  if (typeof post.toneMapping === 'string' && post.toneMapping !== style.toneMapping) {
    warnings.push({ path: 'post.toneMapping', message: `tone mapping ${post.toneMapping} differs from the style's ${style.toneMapping}` });
  }
  if (typeof post.bloom === 'number' && post.bloom > style.post.bloom * 2 + 0.05) {
    warnings.push({ path: 'post.bloom', message: `bloom ${post.bloom} is much stronger than the style's ${style.post.bloom}` });
  }
  fill(post, 'toneMapping', style.toneMapping);
  if (style.post.bloom > 0) fill(post, 'bloom', style.post.bloom);
  if (style.post.grain > 0) fill(post, 'grain', style.post.grain);
  if (style.post.vignette > 0) fill(post, 'vignette', style.post.vignette);
  if (style.post.warmth !== 0) fill(post, 'warmth', style.post.warmth);
  if (style.post.saturation !== 1) fill(post, 'saturation', style.post.saturation);
  if (style.post.contrast !== 1) fill(post, 'contrast', style.post.contrast);
  fill(post, 'shutter', style.post.shutter);
  fill(post, 'motionBlurSamples', style.post.motionBlurSamples);
  if (style.post.ao > 0) fill(post, 'ao', style.post.ao);
  if (!hadPost && Object.keys(post).length === 0) delete scene.post;

  // Camera
  if (Array.isArray(scene.camera)) {
    scene.camera.forEach((shot, i) => {
      if (!isObj(shot)) return;
      if (typeof shot.fov === 'number' && (shot.fov < style.fov.min || shot.fov > style.fov.max)) {
        warnings.push({ path: `camera[${i}].fov`, message: `fov ${shot.fov} is outside the style's lens range (${style.fov.min}-${style.fov.max})` });
      }
      fill(shot, 'fov', style.fov.default);
      if (style.motion.handheld > 0) fill(shot, 'handheld', style.motion.handheld);
      if (style.motion.defaultEase && (shot.type === 'dolly' || shot.type === 'crane')) fill(shot, 'ease', style.motion.defaultEase);
    });
  }

  // Motion feel
  if (style.motion.defaultEase && Array.isArray(scene.objects)) {
    for (const o of scene.objects) {
      if (!isObj(o) || !Array.isArray(o.motion)) continue;
      for (const m of o.motion) if (isObj(m) && EASED.has(String(m.type))) fill(m, 'ease', style.motion.defaultEase);
    }
  }

  // Reveals: cut faces in the palette's "cut" colour, highlights in the accent.
  if (Array.isArray(scene.objects)) {
    for (const o of scene.objects) {
      if (!isObj(o) || !Array.isArray(o.reveal)) continue;
      for (const r of o.reveal) {
        if (!isObj(r)) continue;
        if (r.type === 'cutaway') fill(r, 'capColor', style.palette.cut);
        if (r.type === 'highlight') fill(r, 'color', style.graphics.accent);
      }
    }
  }

  // Captions
  if (isObj(scene.captions)) {
    const c = scene.captions;
    fill(c, 'color', style.captions.color);
    fill(c, 'highlight', style.captions.highlight);
    fill(c, 'stroke', style.captions.stroke);
    fill(c, 'placement', style.captions.placement);
    fill(c, 'size', style.captions.size);
  }

  // On-screen graphics: colours from the style's graphics palette.
  if (Array.isArray(scene.overlays)) {
    for (const o of scene.overlays) {
      if (!isObj(o)) continue;
      fill(o, 'color', style.graphics.color);
      fill(o, 'accent', style.graphics.accent);
      fill(o, 'background', style.graphics.background);
    }
  }
  return { scene, warnings };
}
