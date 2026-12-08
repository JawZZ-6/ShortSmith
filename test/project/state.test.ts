import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  STEPS,
  StepOrderError,
  approveStep,
  assertCanRun,
  createProject,
  loadProject,
  markDraft,
} from '../../src/project/state.ts';
import { projectDir, workspaceRoot } from '../../src/config.ts';

let home: string;
const prevHome = process.env.SHORTSMITH_HOME;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'shortsmith state é '));
  process.env.SHORTSMITH_HOME = home;
});
afterEach(async () => {
  if (prevHome === undefined) delete process.env.SHORTSMITH_HOME;
  else process.env.SHORTSMITH_HOME = prevHome;
  await rm(home, { recursive: true, force: true });
});

async function approveThrough(id: string, last: (typeof STEPS)[number]) {
  for (const step of STEPS) {
    await markDraft(id, step, `hash-${step}`);
    await approveStep(id, step);
    if (step === last) return;
  }
}

describe('project state', () => {
  it('lists steps in pipeline order', () => {
    expect(STEPS).toEqual(['script', 'narration', 'storyboard', 'assets', 'scene', 'render']);
  });

  it('slugifies the name, keeps ids unique, starts every step pending', async () => {
    const a = await createProject('Duck Pond!');
    const b = await createProject('Duck Pond!');
    expect(a.id).toBe('duck-pond');
    expect(b.id).toBe('duck-pond-2');
    expect(a.language).toBe('en');
    for (const step of STEPS) expect(a.steps[step].status).toBe('pending');
  });

  it('resolves the workspace from SHORTSMITH_HOME (path with space and é)', async () => {
    expect(workspaceRoot()).toBe(home);
    const s = await createProject('Round Trip');
    expect(projectDir(s.id)).toBe(path.join(home, 'videos', 'round-trip'));
    const raw = JSON.parse(await readFile(path.join(projectDir(s.id), 'state.json'), 'utf8'));
    expect(raw.id).toBe('round-trip');
    await markDraft(s.id, 'script', 'h1');
    const approved = await approveStep(s.id, 'script');
    expect(approved.steps.script.status).toBe('approved');
    expect((await loadProject(s.id)).steps.script).toMatchObject({ status: 'approved', inputHash: 'h1' });
  });

  it('assertCanRun refuses a step until the previous one is approved', async () => {
    const s = await createProject('gate');
    expect(() => assertCanRun(s, 'script')).not.toThrow();
    expect(() => assertCanRun(s, 'scene')).toThrow(StepOrderError);
    expect(() => assertCanRun(s, 'scene')).toThrow(/assets/);
    await approveThrough(s.id, 'assets');
    const ready = await loadProject(s.id);
    expect(() => assertCanRun(ready, 'scene')).not.toThrow();
  });

  it('re-approving a changed step marks later non-pending steps stale', async () => {
    const s = await createProject('stale');
    await approveThrough(s.id, 'scene');
    await markDraft(s.id, 'narration', 'h2');
    const after = await approveStep(s.id, 'narration');
    expect(after.steps.script.status).toBe('approved');
    expect(after.steps.narration.status).toBe('approved');
    expect(after.steps.storyboard.status).toBe('stale');
    expect(after.steps.assets.status).toBe('stale');
    expect(after.steps.scene.status).toBe('stale');
    expect(after.steps.render.status).toBe('pending');
  });

  it('re-approving with an unchanged hash does not mark later steps stale', async () => {
    const s = await createProject('same');
    await approveThrough(s.id, 'storyboard');
    await markDraft(s.id, 'narration', 'hash-narration');
    const after = await approveStep(s.id, 'narration');
    expect(after.steps.storyboard.status).toBe('approved');
  });

  it('a stale step cannot be approved until it is redone (markDraft)', async () => {
    const s = await createProject('redo');
    await approveThrough(s.id, 'storyboard');
    await markDraft(s.id, 'narration', 'new-narration');
    await approveStep(s.id, 'narration');
    await expect(approveStep(s.id, 'storyboard')).rejects.toThrow(/stale.*redo/i);
    await markDraft(s.id, 'storyboard', 'redone');
    expect((await approveStep(s.id, 'storyboard')).steps.storyboard.status).toBe('approved');
  });

  it('approveStep with an expected hash refuses when the draft changed meanwhile', async () => {
    const s = await createProject('race');
    await markDraft(s.id, 'script', 'seen-by-user');
    await markDraft(s.id, 'script', 'edited-later');
    await expect(approveStep(s.id, 'script', 'seen-by-user')).rejects.toThrow(/changed/);
    expect((await loadProject(s.id)).steps.script.status).toBe('draft');
  });

  it('approveStep on a pending step throws', async () => {
    const s = await createProject('pending');
    await expect(approveStep(s.id, 'script')).rejects.toThrow(/pending/);
  });

  it('loadProject on an unknown id throws a clear error', async () => {
    await expect(loadProject('nope')).rejects.toThrow(/nope/);
  });
});
