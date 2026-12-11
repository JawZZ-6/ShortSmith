import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { withLock } from './lock.ts';
import path from 'node:path';
import { projectDir, videosDir } from '../config.ts';

export type Step = 'script' | 'narration' | 'storyboard' | 'assets' | 'scene' | 'render';
export const STEPS: Step[] = ['script', 'narration', 'storyboard', 'assets', 'scene', 'render'];

export type StepStatus = 'pending' | 'draft' | 'approved' | 'stale';

export interface StepState {
  status: StepStatus;
  inputHash?: string;
  /** Hash that was current the last time this step was approved. */
  approvedHash?: string;
  /** Project-relative files inputHash was computed from (see project/inputs.ts); absent for opaque hashes. */
  inputs?: string[];
  updatedAt?: string;
}

export interface ProjectState {
  id: string;
  language: 'en';
  createdAt: string;
  steps: Record<Step, StepState>;
  /** Per-video budget in USD (overrides SHORTSMITH_BUDGET_USD). */
  budgetUsd?: number;
  /** First half of the assets checkpoint: the asset plan the user approved (hash of assets.json's plan). */
  assetPlan?: { status: 'draft' | 'approved'; hash: string; approvedHash?: string };
  /** The quality gate (design 2026-12-10 quality gate §3): failed review rounds and the person's overrides. */
  gate?: GateState;
}

export interface GateOverride {
  at: string;
  /** scene: the scene hash it unlocks; plan: the hash of the refused plan items. */
  what: 'scene' | 'plan';
  hash: string;
  /** The person's own words in chat, verbatim. */
  words: string;
}

export interface GateState {
  failedRounds: number;
  overrides: GateOverride[];
  /** Hash of the last plan save_asset_plan refused for a hand-built machine (what a plan override covers). */
  refusedPlan?: string;
}

export class StepOrderError extends Error {
  readonly step: Step;
  readonly requires: Step;
  constructor(step: Step, requires: Step, status: StepStatus) {
    super(`Step "${step}" needs "${requires}" to be approved first (it is ${status})`);
    this.name = 'StepOrderError';
    this.step = step;
    this.requires = requires;
  }
}

export function isStep(value: string): value is Step {
  return (STEPS as string[]).includes(value);
}

function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || 'video';
}

function statePath(id: string): string {
  return path.join(projectDir(id), 'state.json');
}

/** Write via temp file + rename so state.json is never half-written. */
async function saveState(state: ProjectState): Promise<void> {
  const file = statePath(state.id);
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
}

export async function createProject(name: string): Promise<ProjectState> {
  const base = slugify(name);
  await mkdir(videosDir(), { recursive: true });
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    try {
      // Non-recursive mkdir fails with EEXIST, which makes the id claim atomic.
      await mkdir(projectDir(id));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw err;
    }
    const steps = Object.fromEntries(STEPS.map((s) => [s, { status: 'pending' }])) as Record<Step, StepState>;
    const state: ProjectState = { id, language: 'en', createdAt: new Date().toISOString(), steps };
    await saveState(state);
    return state;
  }
}

export async function loadProject(id: string): Promise<ProjectState> {
  let raw: string;
  try {
    raw = await readFile(statePath(id), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`Project "${id}" not found`);
    throw err;
  }
  return JSON.parse(raw) as ProjectState;
}

export function assertCanRun(state: ProjectState, step: Step): void {
  const i = STEPS.indexOf(step);
  if (i <= 0) return;
  const prev = STEPS[i - 1];
  const status = state.steps[prev].status;
  if (status !== 'approved') throw new StepOrderError(step, prev, status);
}

/** Updates top-level fields of state.json (not the steps). */
export async function saveStateFields(id: string, patch: Partial<Pick<ProjectState, 'budgetUsd' | 'assetPlan'>>): Promise<ProjectState> {
  return withLock(`state:${id}`, async () => {
    const state = await loadProject(id);
    Object.assign(state, patch);
    await saveState(state);
    return state;
  });
}

/**
 * Marks a step as a draft with the hash of its new output. When the step had been approved with different
 * content, every later non-pending step becomes stale at once (it was built on the old version).
 */
export async function markDraft(id: string, step: Step, inputHash: string, inputs?: string[]): Promise<ProjectState> {
  return withLock(`state:${id}`, () => markDraftUnlocked(id, step, inputHash, inputs));
}

async function markDraftUnlocked(id: string, step: Step, inputHash: string, inputs?: string[]): Promise<ProjectState> {
  const state = await loadProject(id);
  const cur = state.steps[step];
  const now = new Date().toISOString();
  state.steps[step] = { ...cur, status: 'draft', inputHash, inputs, updatedAt: now };
  // Going back to the assets or the storyboard gives the gate a fresh set of fix rounds.
  if ((step === 'assets' || step === 'storyboard') && state.gate && cur.inputHash !== inputHash) state.gate.failedRounds = 0;
  if (cur.approvedHash !== undefined && cur.approvedHash !== inputHash) {
    for (const later of STEPS.slice(STEPS.indexOf(step) + 1)) {
      if (state.steps[later].status !== 'pending') state.steps[later] = { ...state.steps[later], status: 'stale', updatedAt: now };
    }
  }
  await saveState(state);
  return state;
}

/** Throws unless the step is a draft (stale steps must be redone, which makes them drafts again). */
export function assertApprovable(state: ProjectState, step: Step): void {
  const status = state.steps[step].status;
  if (status === 'stale') {
    throw new Error(`Cannot approve "${step}": it is stale because an earlier step changed. Redo it first (that makes it a draft), then approve.`);
  }
  if (status !== 'draft') throw new Error(`Cannot approve "${step}": it is ${status} (only draft steps can be approved)`);
}

/**
 * Approves a draft step. Pass expectedHash (the inputHash the user was shown) to refuse when the draft
 * changed in the meantime.
 */
export async function approveStep(id: string, step: Step, expectedHash?: string): Promise<ProjectState> {
  return withLock(`state:${id}`, () => approveStepUnlocked(id, step, expectedHash));
}

async function approveStepUnlocked(id: string, step: Step, expectedHash?: string): Promise<ProjectState> {
  const state = await loadProject(id);
  const cur = state.steps[step];
  assertApprovable(state, step);
  if (expectedHash !== undefined && cur.inputHash !== expectedHash) {
    throw new Error(`Not approved: "${step}" changed while the user was being asked. Show the user the new version and ask again.`);
  }
  const changed = cur.approvedHash !== cur.inputHash;
  const now = new Date().toISOString();
  state.steps[step] = { ...cur, status: 'approved', approvedHash: cur.inputHash, updatedAt: now };
  if (changed) {
    for (const later of STEPS.slice(STEPS.indexOf(step) + 1)) {
      if (state.steps[later].status !== 'pending') {
        state.steps[later] = { ...state.steps[later], status: 'stale', updatedAt: now };
      }
    }
  }
  await saveState(state);
  return state;
}

/** Changes the gate record under the project lock; returns the new gate state. */
export async function updateGate(id: string, fn: (gate: GateState) => void): Promise<GateState> {
  return withLock(`state:${id}`, async () => {
    const state = await loadProject(id);
    const gate: GateState = state.gate ?? { failedRounds: 0, overrides: [] };
    fn(gate);
    state.gate = gate;
    await saveState(state);
    return gate;
  });
}
