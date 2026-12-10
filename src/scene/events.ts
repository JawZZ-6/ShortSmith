import { kitMechanism } from '../kit/registry.ts';
import { mechanismEvents, type EventTime } from '../runtime/mechanism.ts';
import type { Scene } from './schema.ts';

/** "<mechanism id>.<event>#<n>": the n-th time that event happens (design 2026-12-10 §2). */
export const EVENT_REF = /^([A-Za-z0-9_-]+)\.([a-z0-9-]+)#([1-9][0-9]*)$/;

export class EventRefError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(message);
    this.path = path;
  }
}

/**
 * A copy of the scene with every `atEvent` turned into a time: an sfx cue gets `at`, an overlay moves to start at the
 * event and keeps its length. Throws EventRefError (with the cue's path) for a reference that names no event.
 */
export function resolveEventTimes(scene: Scene): Scene {
  const hasRefs = scene.audio?.sfx?.some((c) => c.atEvent) || scene.overlays?.some((o) => o.atEvent);
  if (!hasRefs) return scene;
  const cache = new Map<string, EventTime[]>();
  const eventsOf = (id: string, path: string): EventTime[] => {
    let ev = cache.get(id);
    if (ev) return ev;
    const cue = scene.mechanisms?.find((m) => m.id === id);
    const obj = cue && scene.objects.find((o) => o.id === cue.object);
    if (!cue || !obj?.kit) {
      throw new EventRefError(path, `no mechanism "${id}" (mechanisms: ${scene.mechanisms?.map((m) => m.id).join(', ') || 'none'})`);
    }
    ev = mechanismEvents(kitMechanism(obj.kit.type, obj.kit.params ?? {}), cue.crank.rpm, scene.format.duration, cue.phaseDeg);
    cache.set(id, ev);
    return ev;
  };
  const timeOf = (ref: string, path: string): number => {
    const m = EVENT_REF.exec(ref);
    if (!m) throw new EventRefError(path, `"${ref}" is not an event reference like "engine.spark#2"`);
    const [, id, name, n] = m;
    const all = eventsOf(id, path);
    const named = all.filter((e) => e.name === name);
    if (!named.length) {
      const names = [...new Set(all.map((e) => e.name))];
      throw new EventRefError(path, `mechanism "${id}" has no "${name}" event in this video (events: ${names.join(', ') || 'none: the crank never turns'})`);
    }
    const hit = named.find((e) => e.index === Number(n));
    if (!hit) {
      throw new EventRefError(path, `"${ref}": there are only ${named.length} ${name} events in this video (at ${named.map((e) => e.time.toFixed(2) + 's').join(', ')})`);
    }
    return hit.time;
  };
  const out: Scene = structuredClone(scene);
  out.audio?.sfx?.forEach((c, i) => {
    if (!c.atEvent) return;
    c.at = timeOf(c.atEvent, `audio.sfx[${i}].atEvent`);
    delete c.atEvent;
  });
  out.overlays?.forEach((o, i) => {
    if (!o.atEvent) return;
    const t = timeOf(o.atEvent, `overlays[${i}].atEvent`);
    o.end = t + (o.end - o.start);
    o.start = t;
    delete o.atEvent;
  });
  return out;
}

/** Every event-reference problem of the scene, as validation errors. */
export function eventRefErrors(scene: Scene): { path: string; message: string }[] {
  const errors: { path: string; message: string }[] = [];
  const probe = (s: Scene) => {
    try {
      resolveEventTimes(s);
    } catch (err) {
      if (err instanceof EventRefError) errors.push({ path: err.path, message: err.message });
      else throw err;
    }
  };
  // One cue at a time, so every bad reference is reported, not only the first.
  const fix = (e: { path: string; message: string }, i: number, kind: string) => ({ ...e, path: e.path.replace(`${kind}[0]`, `${kind}[${i}]`) });
  scene.audio?.sfx?.forEach((c, i) => {
    if (!c.atEvent) return;
    const before = errors.length;
    probe({ ...scene, overlays: [], audio: { ...scene.audio, sfx: [c] } } as Scene);
    for (let k = before; k < errors.length; k++) errors[k] = fix(errors[k], i, 'audio.sfx');
  });
  scene.overlays?.forEach((o, i) => {
    if (!o.atEvent) return;
    const before = errors.length;
    probe({ ...scene, overlays: [o], audio: { ...scene.audio, sfx: [] } } as Scene);
    for (let k = before; k < errors.length; k++) errors[k] = fix(errors[k], i, 'overlays');
  });
  return errors;
}
