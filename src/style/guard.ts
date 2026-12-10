import { assertPlanApproved, type PlanItem } from '../assets/project-assets.ts';
import { lookFix, lookProblem, type Look } from './art.ts';
import { projectStyle } from './store.ts';

/** True when the user approved a plan item for this model with an offStyle reason (the one way past the art rules). */
async function offStyleApproved(projectId: string, covers: (item: PlanItem) => boolean): Promise<boolean> {
  try {
    const data = await assertPlanApproved(projectId);
    return data.plan!.items.some((it) => !!it.offStyle && covers(it));
  } catch {
    return false;
  }
}

/**
 * Refuses a model whose look breaks the project style's art rules, unless the approved asset plan lists it with an
 * offStyle reason. No style, or a style with fidelity "any", allows everything.
 */
export async function guardLook(
  projectId: string,
  what: string,
  look: Look | null,
  covers: (item: PlanItem) => boolean,
  opts: { subject?: string; keptInLibrary?: boolean } = {},
): Promise<void> {
  const style = await projectStyle(projectId);
  if (!style) return;
  const problem = lookProblem(style, look, { subject: opts.subject });
  if (!problem) return;
  if (await offStyleApproved(projectId, covers)) return;
  throw new Error(
    `Refused by this video's style: ${what}: ${problem}. ${lookFix(style)} ` +
      (opts.keptInLibrary ? 'It stays in the library but is not added to this video. ' : '') +
      'If no model in the look can work, put this one in the asset plan with offStyle (why), show the user, and get the plan approved.',
  );
}
