import path from 'node:path';
import type { AssetMeta } from '../library/read.ts';
import type { PlanItem } from '../assets/project-assets.ts';
import type { Storyboard } from '../storyboard/schema.ts';
import type { Style } from './schema.ts';

/**
 * The style's art rules (art and scenery sections of a style): which models fit a look, which text-to-3D prompts fit it,
 * and the short brief each step reads. The tools call these to refuse or warn; nothing here touches files.
 */

export type Look = 'photoreal' | 'stylized' | 'code-built' | 'engineered';

export const LOOK_LABEL: Record<Look, string> = {
  photoreal: 'photoreal (scanned or realistic textured)',
  stylized: 'stylized (low-poly, cartoon or toy-like)',
  'code-built': 'code-built (shapes made from code)',
  engineered: 'engineered (real machine parts from the kit, built from real measurements)',
};

/**
 * What a library asset looks like: its recorded look, else inferred from where it came from. Null for skies (HDRIs fit
 * every look) and for imports whose look was never recorded.
 */
export function lookOf(meta: Pick<AssetMeta, 'kind' | 'source' | 'look' | 'character'> & Partial<Pick<AssetMeta, 'kit'>>): Look | null {
  if (meta.kind === 'hdri') return null;
  if (meta.look) return meta.look;
  if (meta.kit) return 'engineered';
  switch (meta.source) {
    case 'polyhaven':
      return 'photoreal';
    case 'polypizza':
      return 'stylized';
    case 'meshy':
    case 'tripo':
      return 'photoreal';
    case 'procedural':
      // The character builder makes stylized puppets; everything else from code is a code-built shape.
      return meta.character ? 'stylized' : 'code-built';
    default:
      return null;
  }
}

/** Why a model of this look does not fit the style, or null when it fits. `hero`: it is the focal subject of a shot. */
export function lookProblem(style: Style, look: Look | null, opts: { hero?: boolean; subject?: string } = {}): string | null {
  const f = style.art.fidelity;
  if (f === 'any' || look === null) return null;
  if (f === 'photoreal') {
    if (look === 'stylized') return `it is ${LOOK_LABEL.stylized}, and the "${style.name}" look is photoreal: it would read as a toy next to real things`;
    if (look === 'code-built' && opts.hero) {
      return `it is ${LOOK_LABEL['code-built']} and the main subject of a shot, and the "${style.name}" look is photoreal: close up it reads as hand-made, not real`;
    }
    if (look === 'code-built' && opts.subject && opts.subject !== 'scenery') {
      return `it is a ${opts.subject} built from code, and the "${style.name}" look is photoreal: code-built models fit only as scenery (ground, water, plinths, walls)`;
    }
    return null;
  }
  // stylized
  if (look === 'engineered') return `it is ${LOOK_LABEL.engineered}: real metal parts from the kit clash with the "${style.name}" look's cartoon models`;
  if (look === 'photoreal') return `it is ${LOOK_LABEL.photoreal}, and the "${style.name}" look is stylized: a photo scan clashes with cartoon models`;
  return null;
}

/** What to use instead, per look of the style, for refusal messages. */
export function lookFix(style: Style): string {
  switch (style.art.fidelity) {
    case 'photoreal':
      return (
        'Use a photoreal model: a Poly Haven scan, a NASA or Smithsonian scan, a realistic textured model the user imports ' +
        '(look "photoreal"; Sketchfab CC0/CC-BY with PBR textures), or paid text-to-3D with a realistic prompt.'
      );
    case 'stylized':
      return 'Use a stylized model: one Poly Pizza artist set, the character builder, or a crafted Blender or code-built model.';
    default:
      return '';
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words of `list` that appear in `text` as whole words or phrases (case-insensitive). */
export function wordsIn(text: string, list: string[]): string[] {
  return list.filter((w) => new RegExp(`(^|[^a-z0-9])${escapeRe(w.toLowerCase())}($|[^a-z0-9])`, 'i').test(text.toLowerCase()));
}

/** Problems of a text-to-3D prompt under the style's art rules (no override: the prompt is ours to fix). */
export function promptProblems(style: Style, prompt: string): string[] {
  const out: string[] = [];
  const { promptMust, promptAvoid } = style.art;
  if (promptMust.length && wordsIn(prompt, promptMust).length === 0) {
    out.push(`the "${style.name}" look needs the prompt to say ${promptMust.map((w) => `"${w}"`).join(' or ')}`);
  }
  const bad = wordsIn(prompt, promptAvoid);
  if (bad.length) out.push(`the "${style.name}" look does not allow ${bad.map((w) => `"${w}"`).join(', ')} in a prompt`);
  return out;
}

/** The look a plan item will have, when the plan already tells. */
function planItemLook(item: Pick<PlanItem, 'action' | 'look' | 'subject'>, reusedLook?: Look | null): Look | null | undefined {
  switch (item.action) {
    case 'polypizza':
    case 'character':
      return 'stylized';
    case 'procedural':
    case 'author':
      return 'code-built';
    case 'generate':
      return 'photoreal';
    case 'kit':
      return 'engineered';
    case 'reuse':
      return reusedLook;
    case 'import':
      return item.look;
    default:
      return undefined; // polyhaven: a sky fits every look; a model is checked when it is fetched
  }
}

/**
 * Why a plan item breaks the style's art rules (before any offStyle reason is considered), or null. `reusedLook` is the
 * look of the library asset a reuse item names.
 */
export function planItemProblem(style: Style, item: Pick<PlanItem, 'action' | 'look' | 'subject' | 'prompt'>, reusedLook?: Look | null): string | null {
  const f = style.art.fidelity;
  if (f === 'any') return null;
  if (item.action === 'import' && !item.look) {
    return `the "${style.name}" look is ${f}: say what this model looks like with look (photoreal, stylized or code-built)`;
  }
  const look = planItemLook(item, reusedLook);
  if (look === undefined || look === null) return null;
  const subject = item.action === 'procedural' || item.action === 'author' ? (item.subject ?? 'prop') : undefined;
  return lookProblem(style, look, { subject });
}

/** Normalized path for comparing an import item with the file being imported. */
export function samePath(a: string, b: string): boolean {
  const n = (p: string) => path.resolve(p).replace(/\\/g, '/').toLowerCase();
  return n(a) === n(b);
}

/** Warnings for shots whose words do not fit the look (scenery.avoid). */
export function storyboardStyleWarnings(style: Style, sb: Storyboard): string[] {
  const out: string[] = [];
  for (const s of sb.shots) {
    const text = [s.onScreen, s.camera.note ?? '', ...s.assets].join(' ');
    const bad = wordsIn(text, style.scenery.avoid);
    if (bad.length) {
      out.push(
        `shot "${s.id}" says ${bad.map((w) => `"${w}"`).join(', ')}, which does not fit the "${style.name}" look. ` +
          'Rewrite the shot in the look, or change the style with the user.',
      );
    }
  }
  return out;
}

export type BriefStage = 'storyboard' | 'assets' | 'scene';

/** The part of a style a step must follow, small enough to return from every tool of that step. */
export function styleBrief(style: Style, stage: BriefStage): Record<string, unknown> {
  const strip = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && !(Array.isArray(v) && v.length === 0) && v !== false));
  const art = strip({ ...style.art });
  const scenery = strip({ ...style.scenery });
  const base = { name: style.name, description: style.description, fidelity: style.art.fidelity, rules: style.rules };
  if (stage === 'assets') return { ...base, art, scenery: strip({ ground: style.scenery.ground, set: style.scenery.set, sky: style.scenery.sky }) };
  if (stage === 'storyboard') return { ...base, art: strip({ models: style.art.models, characters: style.art.characters }), scenery };
  return { ...base, art: strip({ materials: style.art.materials, heroNeedsTextures: style.art.heroNeedsTextures }), scenery };
}

/**
 * The honest stop (design 2026-12-10 quality gate §3): a machine Codex would build by hand cannot look real, so a real
 * machine video refuses it at the plan instead of failing later at the gate.
 */
export function honestStopMessage(name: string, word: string | null, kitTypes: readonly string[]): string {
  const what = word ? `a hand-built ${word}` : 'a hand-built machine';
  return (
    `"${name}" is ${what}, and it cannot be made real yet: in a real machine video, machines and machine parts come from the ` +
    `part kit (kit types: ${kitTypes.join(', ')}), not from code or a quick Blender build, and neither offStyle nor calling it a ` +
    'prop changes that. Tell the person plainly, before the storyboard goes further, that this subject cannot be made real yet, ' +
    'and suggest a nearby topic the kit can do (kit_list). Supporting props (a stand, a spanner, a gauge) may still be built. ' +
    'Only if the person says in chat to build it anyway: call gate_override with what "plan" and their words, then save this ' +
    'same plan again.'
  );
}

/** Steer for a plan with a kit machine in a look that is not made for real machines. */
export function styleSteer(style: Style | null): string | null {
  if (style?.name === 'workshop' || style?.art.fidelity === 'photoreal') return null;
  return (
    `This plan has a kit machine, but the video's look is ${style ? `"${style.name}"` : 'not set'}. Machines look real in the ` +
    '"workshop" look (dark, contrasty, made for how-it-works videos): set it with project_set_style before the scene, unless ' +
    'the person chose this look on purpose.'
  );
}

/**
 * This plugin makes real-looking vehicle and machine explainers: a plan naming a machine or vehicle part in a look that
 * is not workshop or photoreal is steered there, so the gate judges it as real (and stops what cannot look real).
 */
export function vehicleSteer(style: Style | null, names: string[], machineWord: (name: string) => string | null): string | null {
  if (style?.name === 'workshop' || style?.art.fidelity === 'photoreal') return null;
  const hit = names.find((n) => machineWord(n) !== null);
  if (!hit) return null;
  return (
    `"${hit}" is a machine or vehicle part, but the video's look is ${style ? `"${style.name}"` : 'not set'}. Machine and vehicle ` +
    'explainers use the "workshop" look (project_set_style workshop) so they are judged as real; use another look only if the ' +
    'person asked for it.'
  );
}
