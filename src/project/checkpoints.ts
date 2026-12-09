import type { Step } from './state.ts';

/**
 * Which checkpoints show the user an approval form (an MCP elicitation) and which are a plain "yes" in chat.
 *
 * key (default): forms only where the user's call shapes the whole video: the script, the storyboard and the final
 *   render (whose resolution/frame-rate form is its approval), plus anything that costs money. Narration, the free
 *   asset plan, the assets and the scene preview are approved when the user says yes in chat, so a video asks about
 *   3 forms instead of 8.
 * all: every checkpoint shows a form (the original behaviour). Set SHORTSMITH_CHECKPOINT_FORMS=all.
 */
export type CheckpointForms = 'key' | 'all';

/** Steps whose approve_step shows a form in "key" mode. The render step is approved by its own form in render_video. */
export const FORM_STEPS: readonly Step[] = ['script', 'storyboard'];

export function checkpointForms(): CheckpointForms {
  return process.env.SHORTSMITH_CHECKPOINT_FORMS?.trim().toLowerCase() === 'all' ? 'all' : 'key';
}

/** True when approving this step must go through a form the user answers. */
export function stepNeedsForm(step: Step): boolean {
  return checkpointForms() === 'all' || FORM_STEPS.includes(step);
}

/** True when the asset plan needs a form: always in "all" mode, otherwise only when it would spend money. */
export function assetPlanNeedsForm(estimatedUsd: number): boolean {
  return checkpointForms() === 'all' || estimatedUsd > 0;
}

/** True when the final render's form also approves the render step (no separate approve_step for it). */
export function finalRenderApprovesItself(): boolean {
  return checkpointForms() === 'key';
}
