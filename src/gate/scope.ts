/**
 * What the quality gate covers (design 2026-12-10 quality gate §0): which videos get the realism checks, which objects
 * are subjects, and which frames the server picks.
 */
import { readAsset } from '../library/read.ts';
import { isGroundAsset } from '../scene/lights.ts';
import { resolveEventTimes } from '../scene/events.ts';
import { assetIdOf, type Scene } from '../scene/schema.ts';
import type { PlanItem } from '../assets/project-assets.ts';
import type { Style } from '../style/schema.ts';

/** Words that name a machine or a machine part: these must look engineered in a real video. */
export const MACHINE_WORDS = [
  'carburettor', 'carburetor', 'carb', 'injector', 'throttle body', 'intake', 'manifold', 'ecu', 'engine', 'cylinder',
  'piston', 'crankshaft', 'camshaft', 'valve', 'gearbox', 'transmission', 'clutch', 'sprocket', 'chain', 'brake',
  'caliper', 'disc', 'fork', 'shock', 'suspension', 'radiator', 'exhaust', 'muffler', 'turbo', 'pump', 'alternator',
  'starter', 'motor', 'wheel hub', 'efi', 'throttle', 'crankcase', 'spark plug',
  // Electric vehicles.
  'battery', 'battery pack', 'battery cell', 'busbar', 'inverter', 'electrode', 'bms', 'cell module',
];

/** Supporting props: allowed to be hand-built, and they win over a machine word ("paddock stand for the engine"). */
export const PROP_WORDS = [
  'stand', 'spanner', 'wrench', 'socket', 'torque wrench', 'gauge', 'tool', 'screwdriver', 'bench', 'jack', 'ramp', 'rag', 'bucket',
];

const tokens = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const sameWord = (token: string, word: string) => token === word || token === word + 's' || token === word + 'es';

/** Index of the first place the phrase occurs in the tokens (plural-tolerant on its last word), or -1. */
function find(toks: string[], phrase: string): number {
  const words = phrase.split(' ');
  for (let i = 0; i + words.length <= toks.length; i++) {
    if (words.every((w, j) => (j === words.length - 1 ? sameWord(toks[i + j], w) : toks[i + j] === w))) return i;
  }
  return -1;
}

const LINK_WORDS = new Set(['for', 'of', 'with', 'on', 'in', 'and', 'at', 'beside', 'next', 'to', 'under', 'over', 'from', 'by', 'inside']);

/** The head of a name: its words before the first linking word ("paddock stand" in "paddock stand for the engine"). */
function head(toks: string[]): string[] {
  const i = toks.findIndex((t) => LINK_WORDS.has(t));
  return i < 0 ? toks : toks.slice(0, i);
}

/**
 * The machine word a model's name or tags use (the earliest in the text, the longer phrase on a tie), or null. A prop
 * word wins only as the head noun: "paddock stand for the engine" is a prop, "carburettor on a display stand" is not.
 */
export function machineWord(name: string, tags: string[] = []): string | null {
  const h = head(tokens(name));
  if (h.length && PROP_WORDS.some((w) => find(h, w) >= 0 && find(h, w) + w.split(' ').length === h.length)) return null;
  const toks = tokens([name, ...tags].join(' '));
  let best: { at: number; word: string } | null = null;
  for (const w of MACHINE_WORDS) {
    const at = find(toks, w);
    if (at >= 0 && (!best || at < best.at || (at === best.at && w.length > best.word.length))) best = { at, word: w };
  }
  return best?.word ?? null;
}

type PlanLike = { items: PlanItem[] } | null;

/**
 * A real video: a photoreal look, or the plan has a kit machine, or (in any look but a stylized one) an item planned as a
 * machine (subject "machine") whose name is a machine part, like the failed carb-vs-EFI draft. Everyday words alone
 * ("wooden fork", "bicycle chain") and robots or gadgets alone do not make a playful video real.
 */
export function isRealVideo(style: Style | null, plan: PlanLike): boolean {
  if (style?.art.fidelity === 'photoreal') return true;
  if (plan?.items.some((it) => it.action === 'kit')) return true;
  if (style?.art.fidelity === 'stylized') return false;
  return !!plan?.items.some((it) => it.subject === 'machine' && machineWord(it.name) !== null);
}

/** Objects the gate judges: models and kit machines, minus ground models, HDRIs and built-in worlds and effects. */
export async function subjectIds(scene: Scene): Promise<string[]> {
  const groundY = scene.lights?.ground?.y ?? 0;
  const out: string[] = [];
  for (const o of scene.objects) {
    if (o.kit) {
      out.push(o.id);
      continue;
    }
    if (!o.asset) continue;
    try {
      const { meta } = await readAsset(assetIdOf(o.asset));
      if (meta.kind === 'hdri' || isGroundAsset(meta, o.transform, groundY)) continue;
    } catch {
      // A missing asset is reported by validation; judge it anyway.
    }
    out.push(o.id);
  }
  return out;
}

export const MAX_GATED = 16;
const SAME_FRAME_S = 0.2;

/**
 * The frames the server judges: the middle of every camera shot, the end of every reveal's ease-in, and the middle of
 * every label or arrow. Sorted, deduplicated within 0.2 s, inside the video, at most 16 (evenly picked).
 */
export function gateTimes(scene: Scene): number[] {
  let s = scene;
  try {
    s = resolveEventTimes(scene);
  } catch {
    // Unresolvable event references are reported by validation.
  }
  const last = s.format.duration - 1 / s.format.fps;
  const raw = [
    ...s.camera.map((c) => (c.from + c.to) / 2),
    ...s.objects.flatMap((o) => (o.reveal ?? []).map((r) => r.end)),
    ...(s.overlays ?? []).filter((o) => o.type === 'label' || o.type === 'arrow').map((o) => (o.start + o.end) / 2),
  ]
    .map((t) => Math.min(Math.max(0, Math.round(t * 1000) / 1000), last))
    .sort((a, b) => a - b);
  const times: number[] = [];
  for (const t of raw) if (!times.length || t - times[times.length - 1] > SAME_FRAME_S) times.push(t);
  if (times.length <= MAX_GATED) return times;
  return Array.from({ length: MAX_GATED }, (_, k) => times[Math.round((k * (times.length - 1)) / (MAX_GATED - 1))]);
}
