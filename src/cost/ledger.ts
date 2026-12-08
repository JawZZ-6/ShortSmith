import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { withLock } from '../project/lock.ts';
import { loadProject, type Step } from '../project/state.ts';

/** Default per-video budget (spec §8). */
export const DEFAULT_BUDGET_USD = 5;

export interface CostEntry {
  at: string;
  step: Step;
  what: string;
  usd: number;
}
export interface Ledger {
  budgetUsd: number;
  entries: CostEntry[];
}

function ledgerPath(id: string): string {
  return path.join(projectDir(id), 'costs.json');
}

/** Budget for a video: state.json budgetUsd, else env SHORTSMITH_BUDGET_USD, else $5. */
export async function budgetUsd(id: string): Promise<number> {
  const state = (await loadProject(id)) as { budgetUsd?: unknown };
  if (typeof state.budgetUsd === 'number' && Number.isFinite(state.budgetUsd) && state.budgetUsd >= 0) return state.budgetUsd;
  const raw = process.env.SHORTSMITH_BUDGET_USD?.trim();
  const env = Number(raw);
  if (raw && Number.isFinite(env) && env >= 0) return env;
  return DEFAULT_BUDGET_USD;
}

export async function readLedger(id: string): Promise<Ledger> {
  const budget = await budgetUsd(id);
  try {
    const raw = JSON.parse(await readFile(ledgerPath(id), 'utf8')) as Partial<Ledger>;
    return { budgetUsd: budget, entries: Array.isArray(raw.entries) ? raw.entries : [] };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { budgetUsd: budget, entries: [] };
    throw new Error(`costs.json of "${id}" is unreadable: ${(err as Error).message}`);
  }
}

export function spent(ledger: Ledger): number {
  return ledger.entries.reduce((sum, e) => sum + e.usd, 0);
}

export async function remaining(id: string): Promise<number> {
  const l = await readLedger(id);
  return Math.round((l.budgetUsd - spent(l)) * 1e6) / 1e6;
}

/** Appends a cost. Call only after the paid call succeeded. */
export async function record(id: string, step: Step, what: string, usd: number): Promise<void> {
  await withLock(`costs:${id}`, async () => {
    const l = await readLedger(id);
    l.entries.push({ at: new Date().toISOString(), step, what, usd });
    const file = ledgerPath(id);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(l, null, 2) + '\n', 'utf8');
    await rename(tmp, file);
  });
}
