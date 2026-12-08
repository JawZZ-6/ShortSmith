import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../../src/config.ts';
import { budgetUsd, readLedger, record, remaining } from '../../src/cost/ledger.ts';
import { createProject, loadProject, markDraft, saveStateFields } from '../../src/project/state.ts';
import { setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
const prevBudget = process.env.SHORTSMITH_BUDGET_USD;
beforeEach(async () => {
  ws = await setupWorkspace('ledger');
  delete process.env.SHORTSMITH_BUDGET_USD;
});
afterEach(async () => {
  if (prevBudget === undefined) delete process.env.SHORTSMITH_BUDGET_USD;
  else process.env.SHORTSMITH_BUDGET_USD = prevBudget;
  await ws.cleanup();
});

describe('cost ledger', () => {
  it('defaults to a $5 budget and nothing spent', async () => {
    const { id } = await createProject('ledger');
    expect(await budgetUsd(id)).toBe(5);
    expect(await remaining(id)).toBe(5);
  });

  it('records entries in costs.json and subtracts them', async () => {
    const { id } = await createProject('ledger');
    await record(id, 'narration', 'ElevenLabs narration (300 chars)', 0.024);
    await record(id, 'assets', 'Meshy model', 0.6);
    expect(await remaining(id)).toBeCloseTo(4.376, 6);
    const file = JSON.parse(await readFile(path.join(projectDir(id), 'costs.json'), 'utf8'));
    expect(file.entries).toHaveLength(2);
    expect(file.entries[0]).toMatchObject({ step: 'narration', what: 'ElevenLabs narration (300 chars)', usd: 0.024 });
    expect(file.entries[0].at).toMatch(/^\d{4}-/);
    expect((await readLedger(id)).entries).toHaveLength(2);
  });

  it('parallel records are all kept', async () => {
    const { id } = await createProject('ledger');
    await Promise.all([1, 2, 3, 4, 5].map((n) => record(id, 'assets', `call ${n}`, 0.1)));
    expect((await readLedger(id)).entries).toHaveLength(5);
    expect(await remaining(id)).toBeCloseTo(4.5, 6);
  });

  it('parallel state changes are all kept', async () => {
    const { id } = await createProject('ledger');
    await Promise.all([markDraft(id, 'script', 'h1'), saveStateFields(id, { budgetUsd: 3 }), markDraft(id, 'narration', 'h2')]);
    const st = await loadProject(id);
    expect(st.steps.script.status).toBe('draft');
    expect(st.steps.narration.status).toBe('draft');
    expect(st.budgetUsd).toBe(3);
  });

  it('takes the budget from SHORTSMITH_BUDGET_USD when set', async () => {
    process.env.SHORTSMITH_BUDGET_USD = '2.5';
    const { id } = await createProject('ledger');
    expect(await budgetUsd(id)).toBe(2.5);
  });

  it('a per-project budgetUsd in state.json wins over the env default', async () => {
    process.env.SHORTSMITH_BUDGET_USD = '2.5';
    const { id } = await createProject('ledger');
    const file = path.join(projectDir(id), 'state.json');
    const st = JSON.parse(await readFile(file, 'utf8'));
    st.budgetUsd = 9;
    await (await import('node:fs/promises')).writeFile(file, JSON.stringify(st));
    expect(await budgetUsd(id)).toBe(9);
  });

  it('ignores an invalid env budget', async () => {
    process.env.SHORTSMITH_BUDGET_USD = 'lots';
    const { id } = await createProject('ledger');
    expect(await budgetUsd(id)).toBe(5);
  });
});
