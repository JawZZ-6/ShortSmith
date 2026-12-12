import { kitParamsSchema } from '../kit/registry.ts';
import { eventRefErrors, resolveEventTimes } from './events.ts';
import { groundRule } from './lights.ts';
import { EFFECTS, isEffect } from './effects.ts';
import { voidMessage, voidShots } from './world-lint.ts';
import { motionWarnings } from './motion-lint.ts';
import { BikeRigSchema, type BikeRig } from '../world/rig.ts';
import { mechanismErrors, mechanismWarnings } from './mechanism-lint.ts';
import { assetWarnings } from './asset-lint.ts';
import { access, readFile, stat } from 'node:fs/promises';
import { loadSpots, resolveGarageRefs, type Spots } from '../world/spots.ts';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { readAsset, verifyAssetFile } from '../library/read.ts';
import { mediaDuration } from '../media/probe.ts';
import { SceneSchema, assetIdOf, parseWordsFile, type Anchor, type Scene, type Target } from './schema.ts';
import { bodySizes, ensurePhysics } from '../physics/store.ts';
import { resolveSound } from '../sfx/cues.ts';
import { hasSfx } from '../sfx/library.ts';
import { applyStyle } from '../style/apply.ts';
import { checkAttachments, clipWarnings, triangleWarnings } from './attach.ts';
import { checkRides, mountWarnings } from '../world/ride.ts';
import { placeWarnings, resolvePlaceRefs } from '../world/places.ts';
import { checkAnchorNodes, checkReveals } from './part-check.ts';
import { projectStyle } from '../style/store.ts';

export interface ValidationError {
  path: string;
  message: string;
}
export interface PhysicsSummary {
  bodies: number;
  /** Impacts recorded (they drive automatic impact sounds). */
  contacts: number;
  /** The first 12 impacts by time: t (s), the two objects ("ground" for the floor) and the speed (m/s). */
  impacts: { t: number; a: string; b: string; speed: number }[];
  /** Bodies that fell below physics.killY, and when. */
  fellOut: { object: string; t: number }[];
}
export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
  /** Not blocking: things the user may want to fix (off-style choices). Present only when there are some. */
  warnings?: ValidationError[];
  /** Present when the scene has physics and validated: the bake's summary. */
  physics?: PhysicsSummary;
  /** Present when the scene has a key light: which ground takes its shadows. */
  lights?: { ground: string };
}

export class SceneInvalidError extends Error {
  readonly errors: ValidationError[];
  constructor(projectId: string, errors: ValidationError[]) {
    super(`scene.json of "${projectId}" is invalid:\n` + errors.map((e) => `  ${e.path || '(root)'}: ${e.message}`).join('\n'));
    this.name = 'SceneInvalidError';
    this.errors = errors;
  }
}

/** Slack for times that end "at" the video end (one frame is 0.033 s). */
const TOLERANCE = 0.05;

export function formatPath(parts: readonly PropertyKey[]): string {
  let out = '';
  for (const p of parts) {
    if (typeof p === 'number') out += `[${p}]`;
    else out += out === '' ? String(p) : `.${String(p)}`;
  }
  return out;
}

/** Resolves a project-relative file path; throws if it points outside the project folder. */
export function resolveProjectFile(projectId: string, rel: string): string {
  const dir = projectDir(projectId);
  const abs = path.resolve(dir, rel);
  const relBack = path.relative(dir, abs);
  if (relBack === '' || relBack.startsWith('..') || path.isAbsolute(relBack)) {
    throw new Error(`"${rel}" must be a file inside the project folder`);
  }
  return abs;
}

export function scenePath(projectId: string): string {
  return path.join(projectDir(projectId), 'scene.json');
}

type ParseResult = { scene: Scene; errors: []; warnings: ValidationError[] } | { scene: null; errors: ValidationError[] };

async function parseSceneFile(projectId: string): Promise<ParseResult> {
  let text: string;
  try {
    text = await readFile(scenePath(projectId), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { scene: null, errors: [{ path: '', message: `scene.json not found in ${projectDir(projectId)}` }] };
    }
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { scene: null, errors: [{ path: '', message: `scene.json is not valid JSON: ${(err as Error).message}` }] };
  }
  // Garage spots and views become plain positions and held shots before anything else reads the scene.
  const garageErrors = resolveGarageRefs(json, await garageSpots());
  if (garageErrors.length) return { scene: null, errors: garageErrors };
  // A place follows its bike's path (after the garage, which may have placed that bike).
  const placeErrors = resolvePlaceRefs(json);
  if (placeErrors.length) return { scene: null, errors: placeErrors };
  let warnings: ValidationError[] = [];
  let style;
  try {
    style = await projectStyle(projectId);
  } catch (err) {
    return { scene: null, errors: [{ path: 'style.json', message: `the project's style.json is invalid: ${(err as Error).message}` }] };
  }
  if (style) ({ scene: json, warnings } = applyStyle(json, style));
  const parsed = SceneSchema.safeParse(json);
  if (!parsed.success) {
    return { scene: null, errors: parsed.error.issues.map((i) => ({ path: formatPath(i.path), message: i.message })) };
  }
  return { scene: parsed.data, errors: [], warnings };
}

/** The installed garage's spots, or null when the garage is not installed. */
async function garageSpots(): Promise<Spots | null> {
  try {
    const { modelPath } = await readAsset('garage');
    return await loadSpots(path.dirname(modelPath));
  } catch {
    return null;
  }
}

async function crossCheck(projectId: string, scene: Scene): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];
  const add = (p: string, message: string) => errors.push({ path: p, message });
  const { width, height, duration } = scene.format;

  if (width % 2 !== 0) add('format.width', `width ${width} must be even (H.264 yuv420p needs even sizes)`);
  if (height % 2 !== 0) add('format.height', `height ${height} must be even (H.264 yuv420p needs even sizes)`);

  // Objects: ids, assets, motion windows.
  const ids = new Set<string>();
  scene.objects.forEach((o, i) => {
    if (ids.has(o.id)) add(`objects[${i}].id`, `duplicate object id "${o.id}"`);
    ids.add(o.id);
  });
  const checkTarget = (p: string, t: Target | undefined) => {
    if (typeof t === 'string' && !ids.has(t)) add(p, `unknown object "${t}" (known: ${[...ids].join(', ') || 'none'})`);
  };
  const checkWindow = (p: string, start: number, end: number, what: string) => {
    if (end <= start) add(p, `${what} must end after it starts (${start}s → ${end}s)`);
    if (end > duration) add(p, `${what} ends at ${end}s, after the video ends (${duration}s)`);
  };

  for (const [i, o] of scene.objects.entries()) {
    const base = `objects[${i}]`;
    if ([o.asset, o.custom, o.kit].filter((x) => x !== undefined).length > 1) {
      add(base, `object "${o.id}" has more than one of "asset", "custom" and "kit": use one`);
    } else if (o.kit !== undefined) {
      if (o.animation) add(`${base}.animation`, `a kit machine has no animation clips: its parts move by "mechanisms"`);
      const r = kitParamsSchema(o.kit.type).safeParse(o.kit.params ?? {});
      if (!r.success) for (const i of r.error.issues) add(`${base}.kit.params${i.path.length ? '.' + i.path.join('.') : ''}`, i.message);
    } else if (o.custom !== undefined) {
      if (o.animation) add(`${base}.animation`, `"${o.custom}" is a built-in effect and has no animation clips`);
      if (!isEffect(o.custom)) {
        add(`${base}.custom`, `unknown built-in effect "${o.custom}" (built in: ${Object.keys(EFFECTS).join(', ')})`);
      } else {
        const r = EFFECTS[o.custom].safeParse(o.params ?? {});
        if (!r.success) for (const i of r.error.issues) add(`${base}.params${i.path.length ? '.' + i.path.join('.') : ''}`, i.message);
      }
    } else if (o.asset === undefined) {
      add(base, `object "${o.id}" needs an "asset"`);
    } else {
      const id = assetIdOf(o.asset);
      try {
        const { meta, modelPath } = await readAsset(id);
        if (meta.kind === 'hdri') {
          add(`${base}.asset`, `asset "${id}" is an HDRI; use it as environment.hdri, not as an object`);
        } else {
          const problem = await verifyAssetFile(id, meta, modelPath);
          if (problem) add(`${base}.asset`, problem);
          if (o.bike) {
            if (meta.canon?.recipe !== 'bike' || !(await stat(path.join(path.dirname(modelPath), 'rig.json')).catch(() => null))) {
              add(`${base}.bike`, `"${id}" is not a J's-world bike (prepared by world_install, with a rig.json): use lib:bike-naked, lib:bike-racing or lib:bike-supermoto`);
            }
            if (o.motion?.some((m) => m.type === 'path')) add(`${base}.motion`, 'a bike moves along its bike.path: remove the path motion');
            if (o.bike.parked) {
              const rig = await readFile(path.join(path.dirname(modelPath), 'rig.json'), 'utf8').then((x) => JSON.parse(x) as { kickstand?: unknown }).catch(() => null);
              if (rig && !rig.kickstand) add(`${base}.bike.parked`, `${id} has no kickstand mapped, so it cannot stand on its own: give it a path and speed (J riding or holding it at a stop), or park a bike that has one (bike-naked)`);
            }
          }
          else if (o.animation) {
            const segs = [{ ...o.animation, path: `${base}.animation` }, ...(o.animation.then ?? []).map((x, k) => ({ ...x, path: `${base}.animation.then[${k}]` }))];
            for (const seg of segs) {
              if (!meta.animations.includes(seg.clip)) {
                add(`${seg.path}.clip`, `asset "${id}" has no clip "${seg.clip}" (has: ${meta.animations.join(', ') || 'none'})`);
              } else if (seg.matchSpeed) {
                if (!o.motion?.some((m) => m.type === 'path')) add(`${seg.path}.matchSpeed`, 'matchSpeed ties the clip to the distance travelled along a path: add a path motion');
                else if (!meta.character?.clips[seg.clip]?.strideM) {
                  add(`${seg.path}.matchSpeed`, `clip "${seg.clip}" of "${id}" has no measured stride (only a character's Walk and Run do): use speed instead`);
                }
              }
            }
            for (const [k, x] of (o.animation.then ?? []).entries()) {
              if (x.at >= duration) add(`${base}.animation.then[${k}].at`, `starts at ${x.at}s, after the video ends (${duration}s)`);
              const prev = k === 0 ? o.animation.clip : o.animation.then![k - 1].clip;
              if (x.clip === prev) {
                add(`${base}.animation.then[${k}].clip`, `the same clip "${x.clip}" as the segment before it: merge the two into one segment`);
              }
            }
          }
        }
      } catch (err) {
        add(`${base}.asset`, (err as Error).message);
      }
    }
    let paths = 0;
    o.motion?.forEach((m, j) => {
      const mp = `${base}.motion[${j}]`;
      if (m.type === 'path' && ++paths > 1) {
        add(mp, `object "${o.id}" can have only one path motion; put all the waypoints in one path`);
      }
      if (m.type === 'path') checkWindow(mp, m.from, m.to, `path motion of "${o.id}"`);
      if (m.type === 'scale' || m.type === 'fade') checkWindow(mp, m.start, m.end, `${m.type} motion of "${o.id}"`);
      if (m.type === 'wobble' && m.end !== undefined) checkWindow(mp, m.start, m.end, `wobble motion of "${o.id}"`);
      if (m.type === 'squash' && m.at > duration) add(`${mp}.at`, `squash of "${o.id}" at ${m.at}s is after the video ends (${duration}s)`);
      if (m.type === 'lookAt') {
        checkTarget(`${mp}.target`, m.target);
        if (m.target === o.id) add(`${mp}.target`, `object "${o.id}" cannot look at itself`);
      }
    });
  }

  for (const e of await checkAttachments(scene)) add(e.path, e.message);
  for (const e of await checkRides(scene)) add(e.path, e.message);
  for (const e of await checkReveals(scene)) add(e.path, e.message);
  for (const e of await checkAnchorNodes(scene)) add(e.path, e.message);
  for (const e of mechanismErrors(scene)) add(e.path, e.message);

  const driven = new Set<string>();
  const mechIds = new Set<string>();
  scene.mechanisms?.forEach((m, i) => {
    const o = scene.objects.find((x) => x.id === m.object);
    if (mechIds.has(m.id)) add(`mechanisms[${i}].id`, `duplicate mechanism id "${m.id}"`);
    mechIds.add(m.id);
    if (!o) add(`mechanisms[${i}].object`, `unknown object "${m.object}" (known: ${[...ids].join(', ') || 'none'})`);
    else if (!o.kit) add(`mechanisms[${i}].object`, `"${m.object}" is not a kit machine: a mechanism drives an object with "kit"`);
    else if (driven.has(m.object)) add(`mechanisms[${i}].object`, `"${m.object}" already has a mechanism: put all its rpm keys in one`);
    driven.add(m.object);
    m.crank.rpm.forEach((k, j) => {
      if (k.at > duration) add(`mechanisms[${i}].crank.rpm[${j}].at`, `key at ${k.at}s is after the video ends (${duration}s)`);
    });
  });

  if (scene.physics) {
    const sizes = await bodySizes(scene);
    const seen = new Set<string>();
    const DRIVERS = new Set(['path', 'bob', 'rotate', 'lookAt']);
    scene.physics.bodies.forEach((b, i) => {
      const p = `physics.bodies[${i}]`;
      const o = scene.objects.find((x) => x.id === b.object);
      if (!o) {
        add(`${p}.object`, `unknown object "${b.object}" (known: ${[...ids].join(', ') || 'none'})`);
        return;
      }
      if (seen.has(b.object)) add(`${p}.object`, `object "${b.object}" already has a physics body`);
      seen.add(b.object);
      const driver = b.type === 'kinematic' ? undefined : (o.motion ?? []).find((m) => DRIVERS.has(m.type));
      if (driver) {
        add(
          `${p}.object`,
          `"${o.id}" has a ${driver.type} motion and a ${b.type} physics body: the ${driver.type} and physics would both drive it. ` +
            'Remove the motion, or make the body "kinematic" (it then follows its motion and pushes dynamic bodies).',
        );
      }
      if (b.size === undefined && !sizes[o.id]) {
        add(`${p}.collider`, `the asset of "${o.id}" has no measured size; give the body a "size" ([w, h, d] in metres)`);
      }
      if (b.start > duration) add(`${p}.start`, `starts at ${b.start}s, after the video ends (${duration}s)`);
      b.impulses.forEach((imp, j) => {
        if (imp.at > duration) add(`${p}.impulses[${j}].at`, `impulse at ${imp.at}s is after the video ends (${duration}s)`);
      });
    });
  }

  if (scene.environment.hdri) {
    const id = assetIdOf(scene.environment.hdri);
    try {
      const { meta, modelPath } = await readAsset(id);
      if (meta.kind !== 'hdri') add('environment.hdri', `asset "${id}" is a ${meta.kind}, not an HDRI`);
      else {
        const problem = await verifyAssetFile(id, meta, modelPath);
        if (problem) add('environment.hdri', problem);
      }
    } catch (err) {
      add('environment.hdri', (err as Error).message);
    }
  }

  // Camera: each shot has positive length inside the video; shots tile [0, duration] in order.
  const shotIds = new Set<string>();
  scene.camera.forEach((c, i) => {
    const p = `camera[${i}]`;
    if (shotIds.has(c.shot)) add(`${p}.shot`, `duplicate shot id "${c.shot}"`);
    shotIds.add(c.shot);
    if (c.from === c.to) add(p, `shot "${c.shot}" has zero length (${c.from}s → ${c.to}s)`);
    else if (c.to < c.from) add(p, `shot "${c.shot}" ends before it starts (${c.from}s → ${c.to}s)`);
    if (c.from < 0) add(`${p}.from`, `shot "${c.shot}" starts before 0s`);
    if (c.to > duration) add(`${p}.to`, `shot "${c.shot}" ends at ${c.to}s, after the video ends (${duration}s)`);
    if (i === 0 && c.from !== 0) add(`${p}.from`, `first shot "${c.shot}" must start at 0s (starts at ${c.from}s)`);
    if (i === 0 && c.transition && c.transition.type !== 'cut') add(`${p}.transition`, 'the first shot has nothing to transition from: remove its transition');
    if (i > 0) {
      const prev = scene.camera[i - 1];
      if (c.from < prev.to) add(`${p}.from`, `shots "${prev.shot}" and "${c.shot}" overlap (${prev.shot} ends at ${prev.to}s, ${c.shot} starts at ${c.from}s)`);
      else if (c.from > prev.to) add(`${p}.from`, `gap between shots "${prev.shot}" and "${c.shot}" (${prev.to}s → ${c.from}s)`);
    }
    if (i === scene.camera.length - 1 && c.to < duration) {
      add(`${p}.to`, `last shot "${c.shot}" ends at ${c.to}s but the video lasts ${duration}s`);
    }
    if (c.type === 'static' || c.type === 'dolly') checkTarget(`${p}.lookAt`, c.lookAt);
    else if (c.type === 'frame') checkTarget(`${p}.object`, c.object);
    else checkTarget(`${p}.target`, c.target);
  });

  const focus = scene.post?.dof?.focus;
  if (typeof focus === 'string') checkTarget('post.dof.focus', focus);
  else if (focus) {
    focus.forEach((k, i) => {
      checkTarget(`post.dof.focus[${i}].target`, k.target);
      if (k.at > duration) add(`post.dof.focus[${i}].at`, `focus key at ${k.at}s is after the video ends (${duration}s)`);
      if (i > 0 && k.at < focus[i - 1].at) add(`post.dof.focus[${i}].at`, 'focus keys must be in time order');
    });
  }

  // On-screen graphics.
  scene.overlays?.forEach((ov, i) => {
    const p = `overlays[${i}]`;
    if (ov.end <= ov.start) add(p, `overlay ends before it starts (${ov.start}s → ${ov.end}s)`);
    else if (ov.end > duration + TOLERANCE) add(p, `overlay ends at ${ov.end}s, after the video ends (${duration}s)`);
    const anchors: [string, Anchor][] = ov.type === 'arrow' ? [[`${p}.from`, ov.from], [`${p}.to`, ov.to]] : [[`${p}.anchor`, ov.anchor]];
    for (const [ap, a] of anchors) if ('object' in a && !ids.has(a.object)) add(`${ap}.object`, `unknown object "${a.object}" (known: ${[...ids].join(', ') || 'none'})`);
    if (ov.type === 'label' && !('object' in ov.anchor)) add(`${p}.anchor`, 'a label points at an object: use { "object": "<id>" }');
  });

  // Sound design.
  const audio = scene.audio;
  if (audio?.sfx?.length || audio?.ambience || audio?.impacts) {
    const style = await projectStyle(projectId).catch(() => null);
    const checkSound = async (p: string, sound: string) => {
      const id = resolveSound(sound, style);
      if (!(await hasSfx(id))) {
        add(p, `unknown sound "${id}"${id !== sound ? ` (the style's "${sound}" sound)` : ''}: find one with sfx_search, or use a role (impact, whoosh, ambience)`);
      }
    };
    const shots = scene.camera.map((c) => c.shot);
    for (const [i, c] of (audio.sfx ?? []).entries()) {
      const p = `audio.sfx[${i}]`;
      await checkSound(`${p}.sound`, c.sound);
      let t: number | undefined;
      if (c.atShot !== undefined) {
        const shot = scene.camera.find((s) => s.shot === c.atShot);
        if (!shot) add(`${p}.atShot`, `unknown shot "${c.atShot}" (known: ${shots.join(', ')})`);
        else t = shot.from + c.offset;
      } else t = (c.at ?? 0) + c.offset;
      if (t !== undefined && (t < 0 || t >= duration)) {
        add(c.atShot !== undefined ? `${p}.offset` : `${p}.at`, `the sound would play at ${Number(t.toFixed(3))}s, outside the video (0-${duration}s)`);
      }
    }
    if (audio.ambience) await checkSound('audio.ambience.sound', audio.ambience.sound);
    if (audio.impacts) {
      if (!scene.physics) add('audio.impacts', 'automatic impact sounds come from the physics simulation: add a "physics" section, or use audio.sfx cues');
      await checkSound('audio.impacts.sound', audio.impacts.sound ?? 'impact');
    }
  }

  // Project files.
  const checkFile = async (p: string, rel: string): Promise<string | null> => {
    let abs: string;
    try {
      abs = resolveProjectFile(projectId, rel);
    } catch (err) {
      add(p, (err as Error).message);
      return null;
    }
    try {
      await access(abs);
      return abs;
    } catch {
      add(p, `file "${rel}" not found in the project folder`);
      return null;
    }
  };
  if (scene.captions) {
    const abs = await checkFile('captions.source', scene.captions.source);
    if (abs) {
      try {
        const words = parseWordsFile(JSON.parse(await readFile(abs, 'utf8')));
        const late = words.find((w) => w.end > duration + TOLERANCE);
        if (late) add('captions.source', `caption word "${late.text}" ends at ${late.end}s, after the video ends (${duration}s)`);
      } catch (err) {
        add('captions.source', `"${scene.captions.source}" is not a valid words file ({ words: [{text,start,end}] }): ${(err as Error).message}`);
      }
    }
  }
  if (scene.audio?.narration) {
    const abs = await checkFile('audio.narration', scene.audio.narration);
    if (abs) {
      try {
        const len = await mediaDuration(abs);
        if (len > duration + TOLERANCE) {
          add('audio.narration', `narration lasts ${len.toFixed(2)}s but the video is ${duration}s; it would be cut off. Make format.duration at least ${Math.ceil(len * 10) / 10}s.`);
        }
      } catch (err) {
        add('audio.narration', `cannot read "${scene.audio.narration}" as audio: ${(err as Error).message}`);
      }
    }
  }
  if (scene.audio?.music) await checkFile('audio.music.file', scene.audio.music.file);

  return errors;
}

export async function validateScene(projectId: string): Promise<ValidationResult> {
  const parsed = await parseSceneFile(projectId);
  if (!parsed.scene) return { ok: false, errors: parsed.errors };
  const errors = await crossCheck(projectId, parsed.scene);
  const style = errors.length ? null : await projectStyle(projectId).catch(() => null);
  if (!errors.length) {
    // No void: with a style (every real video has one) a shot without a world is an error; without one, a warning.
    const backdrop = style?.scenery.world.backdrop;
    const suggestion = backdrop
      ? JSON.stringify({ id: 'world', custom: 'backdrop', transform: { position: [0, 0, 0] }, params: backdrop }) + ` (the "${style!.name}" backdrop)`
      : undefined;
    for (const v of voidShots(parsed.scene)) {
      const item = { path: `camera[${v.index}]`, message: voidMessage(v, suggestion) };
      if (style) errors.push(item);
      else parsed.warnings.push(item);
    }
  }
  if (!errors.length) errors.push(...eventRefErrors(parsed.scene));
  const allWarnings = [...parsed.warnings, ...(errors.length ? [] : [...(await clipWarnings(parsed.scene)), ...(await triangleWarnings(parsed.scene)), ...motionWarnings(parsed.scene, await bikeRigs(parsed.scene)), ...mountWarnings(parsed.scene, await bikeRigs(parsed.scene)), ...placeWarnings(parsed.scene as never), ...mechanismWarnings(parsed.scene), ...(await assetWarnings(parsed.scene, style))])];
  const rule = errors.length ? null : await groundRule(parsed.scene);
  const warn = { ...(allWarnings.length ? { warnings: allWarnings } : {}), ...(rule ? { lights: { ground: rule } } : {}) };
  if (errors.length || !parsed.scene.physics) return { ok: errors.length === 0, errors, ...warn };
  try {
    const bake = (await ensurePhysics(projectId, parsed.scene))!;
    return {
      ok: true,
      errors,
      ...warn,
      physics: { bodies: parsed.scene.physics.bodies.length, contacts: bake.contacts.length, impacts: bake.contacts.slice(0, 12), fellOut: bake.fellOut },
    };
  } catch (err) {
    return { ok: false, errors: [{ path: 'physics', message: `the physics bake failed: ${(err as Error).message}` }] };
  }
}

/** Loads scene.json with defaults applied; throws SceneInvalidError unless it validates. */
export async function loadScene(projectId: string): Promise<Scene> {
  const parsed = await parseSceneFile(projectId);
  if (!parsed.scene) throw new SceneInvalidError(projectId, parsed.errors);
  const errors = await crossCheck(projectId, parsed.scene);
  if (!errors.length) errors.push(...eventRefErrors(parsed.scene));
  if (errors.length) throw new SceneInvalidError(projectId, errors);
  return resolveEventTimes(parsed.scene);
}

/** Each bike object's installed rig.json (its real figures for the riding checks), by object id; skips any not found. */
async function bikeRigs(scene: Scene): Promise<Record<string, BikeRig>> {
  const out: Record<string, BikeRig> = {};
  for (const o of scene.objects) {
    if (!o.bike || o.asset === undefined) continue;
    try {
      const { modelPath } = await readAsset(assetIdOf(o.asset));
      out[o.id] = BikeRigSchema.parse(JSON.parse(await readFile(path.join(path.dirname(modelPath), 'rig.json'), 'utf8')));
    } catch {
      // Reported by the asset checks.
    }
  }
  return out;
}
