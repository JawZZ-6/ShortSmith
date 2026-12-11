/**
 * The gate's judgement and lock (design 2026-12-10 quality gate §2-3): Codex scores every preview frame on fixed
 * questions; scene approval and the final render stay locked until the measured report and the scorecard both pass for
 * the current scene. Three failing rounds, then an honest stop. Only the person can override, in chat.
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, updateGate } from '../project/state.ts';
import { projectStyle } from '../style/store.ts';
import { readQuality, readScorecard, sceneHash, writeScorecard, type Answer, type QualityReport, type Scorecard } from './store.ts';

export const QUESTIONS = {
  real: 'Would a viewer believe this is a photo or film of a real object, not a 3D model?',
  reference: 'Is it at least as good as the matching reference still (named by the tool)?',
  attached: 'Is every part attached to something real (no parts hanging in the air without a reason)?',
  framing: 'Does the subject fill the frame, with nothing important under the captions or the platform buttons?',
  materials: 'Do the materials look like what they are (cast aluminium, machined steel, rubber), with wear?',
  story: 'Does the frame show what the narration says at that moment?',
} as const;
export type Question = keyof typeof QUESTIONS;
/** Asked only in real videos (design §0). */
export const REAL_ONLY: Question[] = ['real', 'reference', 'materials'];
export const MAX_ROUNDS = 3;
const MIN_EVIDENCE = 12;

export function questionsFor(real: boolean): Question[] {
  return (Object.keys(QUESTIONS) as Question[]).filter((q) => real || !REAL_ONLY.includes(q));
}

const STOP_MESSAGE =
  'You have used all three fix rounds for this scene. Stop fixing: tell the person plainly what you could not fix and why, ' +
  'show them the preview frames, and suggest what would fix it (a part the kit lacks, a model that does not exist for free). ' +
  'Do not show the draft as a result. Only the person can let it through: if they say in chat to use it anyway, record ' +
  'their words with gate_override.';

/** Reference stills for the project's look (references/<style>/ in the plugin), for scorecard question 2. */
export async function referenceStills(id: string): Promise<string[]> {
  const style = await projectStyle(id);
  if (!style?.name) return [];
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'references', style.name);
  try {
    return (await readdir(dir)).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort().map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

async function currentReport(id: string): Promise<{ hash: string; report: QualityReport }> {
  const hash = await sceneHash(id);
  const report = await readQuality(id);
  if (!report || report.frames.length === 0) throw new Error('No preview frames have been judged yet: run preview_frames and review_frames first.');
  if (report.sceneHash !== hash) {
    throw new Error('The scene changed since the last preview_frames: run preview_frames and review_frames again for the current scene.');
  }
  return { hash, report };
}

const sameFile = (a: string, b: string) => a === b || path.basename(a) === path.basename(b);

/**
 * review_frames: checks and stores Codex's scorecard for the latest previews. A scorecard with any "no", or a failing
 * measured report, is one failed round.
 */
export async function reviewFrames(
  id: string,
  frames: { file: string; answers: Record<string, Answer> }[],
): Promise<{ pass: boolean; roundsLeft: number; stop?: true; message: string; references: string[]; failing: { file: string; problems: string[] }[] }> {
  const { hash, report } = await currentReport(id);
  const state = await loadProject(id);
  if ((state.gate?.failedRounds ?? 0) >= MAX_ROUNDS) throw new Error(STOP_MESSAGE);
  const asked = questionsFor(report.real);
  const problems: string[] = [];
  const scored: Scorecard['frames'] = [];
  for (const f of report.frames) {
    const given = frames.find((g) => sameFile(g.file, f.file));
    if (!given) {
      problems.push(`${path.basename(f.file)} is not scored: look at it and answer every question`);
      continue;
    }
    for (const q of asked) {
      const a = given.answers[q];
      const where = `${path.basename(f.file)} "${q}"`;
      if (!a) problems.push(`${where}: answer it (${QUESTIONS[q]})`);
      else if (a.evidence.trim().length < MIN_EVIDENCE) problems.push(`${where}: give evidence naming what is on screen (at least ${MIN_EVIDENCE} characters)`);
      else if (!a.yes && !a.fix?.trim()) problems.push(`${where}: a "no" needs a fix saying what will change`);
    }
    scored.push({ file: f.file, sha256: f.sha256, answers: Object.fromEntries(asked.map((q) => [q, given.answers[q]])) });
  }
  for (const g of frames) {
    if (!report.frames.some((f) => sameFile(g.file, f.file))) problems.push(`${path.basename(g.file)} is not one of the latest preview frames`);
  }
  if (problems.length) throw new Error(`Scorecard not accepted: ${problems.join('; ')}.`);

  const failing = report.frames.flatMap((f) => {
    const s = scored.find((x) => x.file === f.file)!;
    const list = [
      ...f.checks.filter((c) => !c.pass).map((c) => c.message ?? c.name),
      ...asked.filter((q) => !s.answers[q].yes).map((q) => `${q}: ${s.answers[q].fix}`),
    ];
    return list.length ? [{ file: f.file, problems: list }] : [];
  });
  const pass = report.pass && failing.length === 0;
  await writeScorecard(id, { sceneHash: hash, frames: scored, pass, createdAt: new Date().toISOString() });
  const references = await referenceStills(id);
  if (pass) return { pass, roundsLeft: MAX_ROUNDS - (state.gate?.failedRounds ?? 0), message: 'The gate passed: show the frames to the user and ask about the scene.', references, failing };
  const gate = await updateGate(id, (g) => {
    // Checked again under the lock: two scorecards sent at once must not squeeze in an extra round.
    if (g.failedRounds >= MAX_ROUNDS) throw new Error(STOP_MESSAGE);
    g.failedRounds += 1;
  });
  const roundsLeft = Math.max(0, MAX_ROUNDS - gate.failedRounds);
  if (roundsLeft === 0) return { pass, roundsLeft, stop: true, message: STOP_MESSAGE, references, failing };
  return {
    pass,
    roundsLeft,
    message: `Not good enough yet (${roundsLeft} round${roundsLeft === 1 ? '' : 's'} left): make every fix, run preview_frames again, look again and score again. Do not show these frames to the user.`,
    references,
    failing,
  };
}

/** Throws unless the current scene passed the gate (measured report and scorecard), or the person overrode it. */
export async function assertGatePassed(id: string, step: 'scene' | 'render'): Promise<void> {
  const hash = await sceneHash(id);
  const state = await loadProject(id);
  if (state.gate?.overrides.some((o) => o.what === 'scene' && o.hash === hash)) return;
  const what = step === 'scene' ? 'The scene cannot be approved' : 'The final render is locked';
  const exhausted = (state.gate?.failedRounds ?? 0) >= MAX_ROUNDS ? ` All three rounds are used: ${STOP_MESSAGE}` : '';
  let report: QualityReport;
  try {
    ({ report } = await currentReport(id));
  } catch (err) {
    throw new Error(`${what}: ${(err as Error).message}${exhausted}`);
  }
  if (!report.pass) {
    const msgs = report.frames.flatMap((f) => f.checks.filter((c) => !c.pass).map((c) => `${path.basename(f.file)}: ${c.message ?? c.name}`));
    throw new Error(`${what}: the preview frames fail the measured checks (${msgs.join('; ')}). Fix them and run preview_frames again.${exhausted}`);
  }
  const card = await readScorecard(id);
  if (!card || card.sceneHash !== hash) throw new Error(`${what}: score the current preview frames with review_frames first.${exhausted}`);
  const covered = report.frames.every((f) => card.frames.some((c) => c.file === f.file && c.sha256 === f.sha256));
  if (!covered) throw new Error(`${what}: the scorecard is for older frames; score the current previews with review_frames.${exhausted}`);
  if (!card.pass) throw new Error(`${what}: the scorecard has "no" answers; make the fixes, preview again and score again.${exhausted}`);
}

/** Records the person's override (their words, verbatim) for the current scene or the last refused plan. */
export async function overrideGate(id: string, what: 'scene' | 'plan', words: string): Promise<{ hash: string }> {
  let hash: string;
  if (what === 'scene') {
    if (((await loadProject(id)).gate?.failedRounds ?? 0) < 1) {
      throw new Error(
        'A scene override is allowed only after the gate has failed at least one round: run preview_frames and review_frames first, ' +
          'and fix what they find. The person can still override after a failed round, in their own words.',
      );
    }
    hash = await sceneHash(id);
  } else {
    const refused = (await loadProject(id)).gate?.refusedPlan;
    if (!refused) throw new Error('No asset plan was refused, so there is nothing to override.');
    hash = refused;
  }
  await updateGate(id, (g) => {
    g.overrides.push({ at: new Date().toISOString(), what, hash, words });
  });
  return { hash };
}

/** Where the gate stands for the current scene (gate_status). */
export async function gateStatus(id: string) {
  const hash = await sceneHash(id);
  const state = await loadProject(id);
  const report = await readQuality(id);
  const card = await readScorecard(id);
  let passed = true;
  let reason: string | undefined;
  try {
    await assertGatePassed(id, 'scene');
  } catch (err) {
    passed = false;
    reason = (err as Error).message;
  }
  return {
    sceneHash: hash,
    passed,
    ...(reason ? { reason } : {}),
    quality: report
      ? { pass: report.pass, current: report.sceneHash === hash, real: report.real, frames: report.frames.map((f) => ({ file: f.file, pass: f.pass, failing: f.checks.filter((c) => !c.pass) })) }
      : null,
    scorecard: card ? { pass: card.pass, current: card.sceneHash === hash, frames: card.frames.length } : null,
    failedRounds: state.gate?.failedRounds ?? 0,
    roundsLeft: Math.max(0, MAX_ROUNDS - (state.gate?.failedRounds ?? 0)),
    overrides: state.gate?.overrides ?? [],
  };
}
