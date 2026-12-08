import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { STEPS, assertCanRun, loadProject, markDraft, type ProjectState, type Step } from './state.ts';

/** Project-relative files whose content a step's approval covers. */
const INPUTS: Partial<Record<Step, string[]>> = {
  script: ['script.md'],
  narration: ['script.md', 'audio/narration.wav', 'audio/words.json'],
  storyboard: ['storyboard.json'],
  assets: ['assets.json'],
  scene: ['scene.json'],
};

export function stepInputs(step: Step): string[] {
  const files = INPUTS[step];
  if (!files) throw new Error(`step "${step}" has no input files`);
  return [...files];
}

/**
 * sha256 over the files, in order. Each file contributes its name and length before its bytes, so
 * moving content between files changes the hash. A missing file hashes as empty.
 */
export async function hashFiles(projectId: string, rels: string[]): Promise<string> {
  const dir = projectDir(projectId);
  const h = createHash('sha256');
  for (const rel of rels) {
    let buf: Buffer;
    try {
      buf = await readFile(path.join(dir, rel));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      buf = Buffer.alloc(0);
    }
    h.update(`${rel}\0${buf.length}\0`);
    h.update(buf);
  }
  return h.digest('hex');
}

/**
 * Throws when a step's files changed after it was drafted (the user would approve something they were not shown).
 * Only steps drafted from files (with recorded `inputs`) are checked.
 */
export async function assertDraftCurrent(state: ProjectState, step: Step): Promise<void> {
  const cur = state.steps[step];
  if (!cur.inputs) return;
  const now = await hashFiles(state.id, cur.inputs);
  if (now !== cur.inputHash) {
    throw new Error(
      `Not approved: ${step} changed since it was drafted (${cur.inputs.join(', ')}). Redo the ${step} step so the user sees the current version.`,
    );
  }
}

/**
 * Throws when an approved step before `step` (or `step` itself when `inclusive`) no longer matches what the user
 * approved, e.g. words.json was edited after narration was approved.
 */
export async function assertUpstreamUnchanged(state: ProjectState, step: Step, inclusive = false): Promise<void> {
  const end = STEPS.indexOf(step) + (inclusive ? 1 : 0);
  for (const prev of STEPS.slice(0, end)) {
    const s = state.steps[prev];
    if (s.status !== 'approved' || !s.inputs) continue;
    const now = await hashFiles(state.id, s.inputs);
    if (now !== s.approvedHash) {
      throw new Error(
        `${prev} changed since it was approved (${s.inputs.join(', ')}). Redo the ${prev} step and ask the user to approve it again.`,
      );
    }
  }
}

/** Loads the project and checks that `step` may run: the step before it is approved and nothing approved has changed since. */
export async function prepareStep(projectId: string, step: Step): Promise<ProjectState> {
  const state = await loadProject(projectId);
  assertCanRun(state, step);
  await assertUpstreamUnchanged(state, step);
  return state;
}

/** Marks `step` as a draft hashed from its input files. */
export async function draftFromFiles(projectId: string, step: Step): Promise<ProjectState> {
  const files = stepInputs(step);
  return markDraft(projectId, step, await hashFiles(projectId, files), files);
}
