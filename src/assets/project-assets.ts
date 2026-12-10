import { KIT_TYPES } from '../kit/kinds.ts';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { projectDir } from '../config.ts';
import { withLock } from '../project/lock.ts';
import { loadProject, saveStateFields } from '../project/state.ts';
import { writeProjectFile } from '../tools/script.ts';

/**
 * assets.json of a video (spec §5 step 4): the asset plan the user approves before anything is fetched or generated,
 * and the list of library assets this video uses (what the contact sheet shows).
 */
export const PlanItemSchema = z.strictObject({
  name: z.string().min(1).describe('What the asset is for, e.g. "the duck"'),
  action: z.enum(['reuse', 'polyhaven', 'polypizza', 'generate', 'procedural', 'import', 'character', 'author', 'kit']),
  kitType: z.enum(KIT_TYPES).optional().describe('kit: the machine type from kit_list'),
  kitParams: z.record(z.string(), z.unknown()).optional().describe('kit: its parameters (defaults for any left out)'),
  path: z.string().optional().describe('import: the absolute path of the model file the user has'),
  subject: z
    .enum(['prop', 'machine', 'scenery', 'creature', 'person'])
    .optional()
    .describe('procedural / author: what the model is. Creatures and people that move need a rigged model (character or import).'),
  assetId: z.string().optional().describe('reuse: the library id'),
  polyhavenId: z.string().optional().describe('polyhaven: the Poly Haven asset id'),
  polypizzaId: z.string().optional().describe('polypizza: the Poly Pizza model id'),
  prompt: z.string().max(800).optional().describe('generate: the text-to-3D prompt'),
  quality: z.enum(['draft', 'standard', 'high']).optional(),
  look: z
    .enum(['photoreal', 'stylized', 'code-built'])
    .optional()
    .describe("import: what the model looks like (required when the video's style is photoreal or stylized)"),
  offStyle: z
    .string()
    .min(10)
    .max(300)
    .optional()
    .describe("Only for an item that breaks the style's art rules: why no in-look model will do. The user sees it when approving."),
  note: z.string().optional(),
  estUsd: z.number().min(0).default(0),
});
export type PlanItem = z.infer<typeof PlanItemSchema>;

export const UsedAssetSchema = z.strictObject({
  assetId: z.string(),
  origin: z.enum(['reused', 'downloaded', 'generated', 'procedural', 'authored']),
  usd: z.number().min(0),
});
export type UsedAsset = z.infer<typeof UsedAssetSchema>;

export const ProjectAssetsSchema = z.strictObject({
  version: z.literal(1),
  plan: z.strictObject({ items: z.array(PlanItemSchema), totalUsd: z.number() }).nullable(),
  used: z.array(UsedAssetSchema),
});
export type ProjectAssets = z.infer<typeof ProjectAssetsSchema>;

export async function readProjectAssets(id: string): Promise<ProjectAssets> {
  try {
    return ProjectAssetsSchema.parse(JSON.parse(await readFile(path.join(projectDir(id), 'assets.json'), 'utf8')));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, plan: null, used: [] };
    throw new Error(`assets.json of "${id}" is invalid: ${(err as Error).message}`);
  }
}

export async function writeProjectAssets(id: string, data: ProjectAssets): Promise<void> {
  await writeProjectFile(id, 'assets.json', JSON.stringify(ProjectAssetsSchema.parse(data), null, 2) + '\n');
}

/** Adds (or updates) an asset in the video's used list. */
export async function addUsed(id: string, used: UsedAsset): Promise<ProjectAssets> {
  return withLock(`assets:${id}`, async () => {
    const data = await readProjectAssets(id);
    const i = data.used.findIndex((u) => u.assetId === used.assetId);
    if (i >= 0) data.used[i] = used;
    else data.used.push(used);
    await writeProjectAssets(id, data);
    return data;
  });
}

export function planHash(plan: ProjectAssets['plan']): string {
  return createHash('sha256').update(JSON.stringify(plan)).digest('hex');
}

/** Removes an asset from the video's used list (the library keeps it). Returns the new data. */
export async function removeUsed(id: string, assetId: string): Promise<ProjectAssets> {
  return withLock(`assets:${id}`, async () => {
    const data = await readProjectAssets(id);
    const before = data.used.length;
    data.used = data.used.filter((u) => u.assetId !== assetId);
    if (data.used.length === before) throw new Error(`This video does not use "${assetId}" (uses: ${data.used.map((u) => u.assetId).join(', ') || 'nothing'})`);
    await writeProjectAssets(id, data);
    return data;
  });
}

/** Saves the plan and marks it as a draft the user must approve (any change resets an earlier approval). */
export async function savePlan(id: string, items: PlanItem[]): Promise<ProjectAssets> {
  return withLock(`assets:${id}`, async () => {
    const data = await readProjectAssets(id);
    const totalUsd = Math.round(items.reduce((s, it) => s + it.estUsd, 0) * 10000) / 10000;
    data.plan = { items, totalUsd };
    await writeProjectAssets(id, data);
    const hash = planHash(data.plan);
    const state = await loadProject(id);
    const prev = state.assetPlan;
    await saveStateFields(id, {
      assetPlan: { status: prev?.approvedHash === hash ? 'approved' : 'draft', hash, ...(prev?.approvedHash ? { approvedHash: prev.approvedHash } : {}) },
    });
    return data;
  });
}

/** Throws unless the current plan is the one the user approved. */
export async function assertPlanApproved(id: string): Promise<ProjectAssets> {
  const state = await loadProject(id);
  const data = await readProjectAssets(id);
  if (!data.plan || !state.assetPlan) throw new Error('There is no asset plan yet. Save one with save_asset_plan and ask the user to approve it (approve_asset_plan).');
  const hash = planHash(data.plan);
  if (state.assetPlan.status !== 'approved' || state.assetPlan.approvedHash !== hash) {
    throw new Error('The asset plan is not approved by the user (or it changed since). Show it to the user and call approve_asset_plan.');
  }
  return data;
}

/** A short single-line rendering of a model-supplied string for a prompt the user reads. */
export function clip(s: string, max = 80): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max - 1) + '…' : one;
}

/** One line per plan item, for the approval prompt: what the user is approving, not the model's account of it. */
export function describePlanItems(plan: NonNullable<ProjectAssets['plan']>): string {
  return plan.items
    .map((it) => describeItem(it) + (it.offStyle ? ` [OFF-STYLE: ${clip(it.offStyle, 120)}]` : ''))
    .join('\n');
}

function describeItem(it: PlanItem): string {
  const name = clip(it.name, 60);
  switch (it.action) {
    case 'reuse':
      return `- ${name}: reuse ${it.assetId}`;
    case 'polyhaven':
      return `- ${name}: Poly Haven ${it.polyhavenId} (free)`;
    case 'polypizza':
      return `- ${name}: Poly Pizza ${it.polypizzaId} (free, artist-made)`;
    case 'generate':
      return `- ${name}: generate ${JSON.stringify(it.prompt ?? '')} (${it.quality ?? 'standard'}, about $${it.estUsd.toFixed(2)})`;
    case 'procedural':
      return `- ${name}: procedural (free)`;
    case 'import':
      return `- ${name}: import ${clip(it.path ?? '?', 100)} (free)`;
    case 'character':
      return `- ${name}: procedural rigged character (free)`;
    case 'author':
      return `- ${name}: Codex builds this ${it.subject ?? 'model'} itself from code (free; simple shapes, looks hand-made)`;
    case 'kit':
      return `- ${name}: ${it.kitType ?? 'machine'} from the part kit (free, built from real measurements)`;
  }
}

/** One-line summary of a plan for the approval prompt. */
export function summarizePlan(plan: NonNullable<ProjectAssets['plan']>): string {
  const n = (a: PlanItem['action']) => plan.items.filter((i) => i.action === a).length;
  const label = { import: 'imported', character: 'characters', author: 'built by Codex', kit: 'from the part kit' } as const;
  const extra = (['import', 'character', 'author', 'kit'] as const).filter((a) => n(a)).map((a) => `, ${n(a)} ${label[a]}`).join('');
  return `${n('reuse')} reused, ${n('polyhaven') + n('polypizza')} downloaded (free), ${n('generate')} generated (about $${plan.totalUsd.toFixed(2)}), ${n('procedural')} procedural${extra}`;
}
