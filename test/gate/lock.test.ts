import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projectDir } from '../../src/config.ts';
import { assertGatePassed, MAX_ROUNDS, QUESTIONS } from '../../src/gate/lock.ts';
import { previewsDir, sceneHash, writeJson, writeQuality } from '../../src/gate/store.ts';
import type { FrameReport } from '../../src/gate/checks.ts';
import { loadProject, markDraft, approveStep } from '../../src/project/state.ts';
import { hashFiles, stepInputs } from '../../src/project/inputs.ts';
import { engineScene } from '../helpers/kit.ts';
import { connect } from '../helpers/mcp.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  ws = await setupWorkspace('gate-lock');
  mcp = await connect();
});
afterEach(async () => {
  await mcp.close();
  await ws.cleanup();
});

const frameFile = (id: string, t: number) => path.join(previewsDir(id), `t${t}.png`);

async function project(): Promise<string> {
  const id = await makeProject(engineScene(), 'gate');
  for (const step of ['script', 'narration', 'storyboard', 'assets'] as const) {
    await markDraft(id, step, `h-${step}`);
    await approveStep(id, step);
  }
  await markDraft(id, 'scene', await hashFiles(id, stepInputs('scene')), stepInputs('scene'));
  return id;
}

/** A measured report for the current scene: frames t1 and t2 (sha "a1", "a2"). */
async function report(id: string, pass = true, real = false): Promise<void> {
  const frames: FrameReport[] = [1, 2].map((t) => ({
    time: t,
    file: frameFile(id, t),
    sha256: `a${t}`,
    checks: pass ? [] : [{ name: 'fill', pass: false, value: 0.05, limit: 0.25, object: 'engine', message: '"engine" covers 5% of the frame: move closer' }],
    pass,
  }));
  await writeQuality(id, { sceneHash: await sceneHash(id), real, frames, pass, createdAt: new Date().toISOString() });
}

type Answer = { yes: boolean; evidence: string; fix?: string };
function answers(real: boolean, no: string[] = []): Record<string, Answer> {
  const keys = Object.keys(QUESTIONS).filter((k) => real || !['real', 'reference', 'materials'].includes(k));
  return Object.fromEntries(
    keys.map((k) => [k, no.includes(k) ? { yes: false, evidence: 'the carb floats over the bench', fix: 'rest it on the stand' } : { yes: true, evidence: 'the engine sits on the floor, centre frame' }]),
  );
}

const review = (id: string, frames: { file: string; answers: Record<string, Answer> }[]) => mcp.call('review_frames', { id, frames });
const both = (id: string, a: Record<string, Answer>) => [1, 2].map((t) => ({ file: frameFile(id, t), answers: a }));

describe('the gate lock', () => {
  it('refuses scene approval with no report', async () => {
    const id = await project();
    await expect(assertGatePassed(id, 'scene')).rejects.toThrow(/run preview_frames and review_frames first/);
    const res = await mcp.call('approve_step', { id, step: 'scene' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/preview_frames/);
  });

  it('refuses with a passing report and no scorecard', async () => {
    const id = await project();
    await report(id);
    await expect(assertGatePassed(id, 'scene')).rejects.toThrow(/review_frames/);
  });

  it('passes when the report and the scorecard pass for the current scene, then the scene can be approved', async () => {
    const id = await project();
    await report(id);
    const r = (await review(id, both(id, answers(false)))).json();
    expect(r.pass).toBe(true);
    await assertGatePassed(id, 'scene');
    await assertGatePassed(id, 'render');
    const res = await mcp.call('approve_step', { id, step: 'scene' });
    expect(res.isError, res.text).toBe(false);
    expect((await loadProject(id)).steps.scene.status).toBe('approved');
  });

  it('refuses when the scorecard was for other frames', async () => {
    const id = await project();
    await report(id);
    await review(id, both(id, answers(false)));
    // Previews rendered again (new pixels): the old scorecard no longer covers them.
    const frames: FrameReport[] = [1, 2].map((t) => ({ time: t, file: frameFile(id, t), sha256: `b${t}`, checks: [], pass: true }));
    await writeQuality(id, { sceneHash: await sceneHash(id), real: false, frames, pass: true, createdAt: new Date().toISOString() });
    await expect(assertGatePassed(id, 'scene')).rejects.toThrow(/older frames/);
  });

  it('refuses again after scene.json changes', async () => {
    const id = await project();
    await report(id);
    await review(id, both(id, answers(false)));
    const s = engineScene();
    s.camera[0].fov = 30;
    await writeFile(path.join(projectDir(id), 'scene.json'), JSON.stringify(s), 'utf8');
    await expect(assertGatePassed(id, 'scene')).rejects.toThrow(/changed since/);
  });

  it("an override covers only the scene it was given for", async () => {
    const id = await project();
    await report(id);
    await review(id, both(id, answers(false, ['attached'])));
    const res = await mcp.call('gate_override', { id, what: 'scene', userWords: 'use it anyway, it is fine for a test' });
    expect(res.isError, res.text).toBe(false);
    await assertGatePassed(id, 'scene');
    expect((await loadProject(id)).gate?.overrides[0].words).toBe('use it anyway, it is fine for a test');
    await writeFile(path.join(projectDir(id), 'scene.json'), JSON.stringify({ ...engineScene(), camera: [{ ...engineScene().camera[0], fov: 30 }] }), 'utf8');
    await expect(assertGatePassed(id, 'scene')).rejects.toThrow();
  });

  it('three failing rounds stop the gate; going back to assets resets the count', async () => {
    const id = await project();
    await report(id);
    let r;
    for (let k = 1; k <= MAX_ROUNDS; k++) {
      r = (await review(id, both(id, answers(false, ['attached'])))).json();
      expect(r.pass).toBe(false);
      expect(r.roundsLeft).toBe(MAX_ROUNDS - k);
    }
    expect(r.stop).toBe(true);
    expect(r.message).toMatch(/tell the person/i);
    await expect(assertGatePassed(id, 'scene')).rejects.toThrow(/three rounds/);
    // A fourth try is refused outright.
    expect((await review(id, both(id, answers(false)))).isError).toBe(true);
    await markDraft(id, 'assets', 'h-assets-2');
    expect((await loadProject(id)).gate?.failedRounds).toBe(0);
  });

  it('the rounds reset only when the assets or storyboard really change', async () => {
    const id = await project();
    await report(id);
    await review(id, both(id, answers(false, ['attached'])));
    await markDraft(id, 'assets', 'h-assets');
    expect((await loadProject(id)).gate?.failedRounds).toBe(1);
    await markDraft(id, 'assets', 'h-assets-new');
    expect((await loadProject(id)).gate?.failedRounds).toBe(0);
  });

  it('a scene override needs a failed round first', async () => {
    const id = await project();
    const early = await mcp.call('gate_override', { id, what: 'scene', userWords: 'use it anyway' });
    expect(early.isError).toBe(true);
    expect(early.text).toMatch(/only after the gate has failed/);
    await report(id);
    await review(id, both(id, answers(false, ['attached'])));
    expect((await mcp.call('gate_override', { id, what: 'scene', userWords: 'use it anyway' })).isError).toBe(false);
  });

  it('two scorecards at once cannot squeeze in a fourth round', async () => {
    const id = await project();
    await report(id);
    for (let k = 0; k < MAX_ROUNDS - 1; k++) await review(id, both(id, answers(false, ['attached'])));
    const both2 = await Promise.all([review(id, both(id, answers(false, ['attached']))), review(id, both(id, answers(false, ['attached'])))]);
    expect(both2.filter((r) => r.isError).length).toBe(1);
    expect((await loadProject(id)).gate?.failedRounds).toBe(MAX_ROUNDS);
  });

  it('a failing measured report counts as a failed round even with all yes', async () => {
    const id = await project();
    await report(id, false);
    const r = (await review(id, both(id, answers(false)))).json();
    expect(r.pass).toBe(false);
    expect(r.roundsLeft).toBe(MAX_ROUNDS - 1);
  });

  it('refuses a "no" without a fix, thin evidence, and unscored frames', async () => {
    const id = await project();
    await report(id);
    const noFix = answers(false);
    noFix.attached = { yes: false, evidence: 'the carb floats over the bench' };
    expect((await review(id, both(id, noFix))).text).toMatch(/fix/);
    const thin = answers(false);
    thin.story = { yes: true, evidence: 'ok' };
    expect((await review(id, both(id, thin))).text).toMatch(/evidence/);
    const one = await review(id, [{ file: frameFile(id, 1), answers: answers(false) }]);
    expect(one.isError).toBe(true);
    expect(one.text).toMatch(/t2\.png/);
    expect((await loadProject(id)).gate?.failedRounds ?? 0).toBe(0);
  });

  it('asks the realism questions only in real videos', async () => {
    const id = await project();
    await report(id, true, true);
    const craftOnly = await review(id, both(id, answers(false)));
    expect(craftOnly.isError).toBe(true);
    expect(craftOnly.text).toMatch(/real/);
    expect((await review(id, both(id, answers(true)))).json().pass).toBe(true);
  });

  it('gate_status reports where the gate stands', async () => {
    const id = await project();
    await report(id);
    const s = (await mcp.call('gate_status', { id })).json();
    expect(s.quality.pass).toBe(true);
    expect(s.quality.current).toBe(true);
    expect(s.scorecard).toBeNull();
    expect(s.roundsLeft).toBe(MAX_ROUNDS);
    expect(s.passed).toBe(false);
  });
});
