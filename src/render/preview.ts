import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { readProjectAssets } from '../assets/project-assets.ts';
import { frameChecks, type Check, type FrameReport } from '../gate/checks.ts';
import { gateTimes, isRealVideo, subjectIds } from '../gate/scope.ts';
import { sceneHash, writeQuality } from '../gate/store.ts';
import { projectStyle } from '../style/store.ts';
import { openRenderer } from './browser.ts';
import { blackShare } from './frame-check.ts';
import { framingReport, type FramingReport } from './framing.ts';

/** The caption line's height on screen per placement (render-page/captions.ts PLACEMENT_Y). */
const CAPTION_Y = { lower: 0.7, center: 0.5, upper: 0.22 } as const;

export interface PreviewResult {
  files: string[];
  webglRenderer: string;
  warning?: string;
  /** How much of the frame the 3D subjects fill at each time; a framing warning means the frame is mostly empty. */
  framing: FramingReport[];
  framingWarnings?: string[];
  /** The frames the server always judges (design §0), included in files. */
  gated: number[];
  /** The measured checks (also in previews/quality.json): failing frames with their failing checks. */
  quality: { pass: boolean; real: boolean; failing: { time: number; file: string; checks: Check[] }[] };
}

/**
 * Renders one PNG per time (seconds) into previews/t<seconds>.png: the gated frames plus the given times. Each frame is
 * measured and checked; the report goes to previews/quality.json with the scene hash.
 */
export async function previewFrames(projectId: string, times: number[]): Promise<PreviewResult> {
  const hash = await sceneHash(projectId);
  const renderer = await openRenderer(projectId);
  try {
    const { fps, duration } = renderer.scene.format;
    const gated = gateTimes(renderer.scene);
    const subjects = await subjectIds(renderer.scene);
    const real = isRealVideo(await projectStyle(projectId), (await readProjectAssets(projectId)).plan) || renderer.scene.objects.some((o) => o.kit);
    const last = Math.max(0, Math.ceil(duration * fps) - 1);
    for (const t of times) {
      if (!Number.isFinite(t) || t < 0 || t > duration) {
        throw new Error(`Time ${t}s is outside the video (0-${duration}s)`);
      }
    }
    const dir = path.join(projectDir(projectId), 'previews');
    await mkdir(dir, { recursive: true });
    const files: string[] = [];
    const framing: FramingReport[] = [];
    const frames: FrameReport[] = [];
    const all = [...new Set([...gated, ...times].map((t) => Number(t.toFixed(3))))].sort((a, b) => a - b);
    for (const t of all) {
      const i = Math.min(Math.round(t * fps), last);
      const stats = await renderer.measure(i, subjects);
      const png = await renderer.frame(i);
      const file = path.join(dir, `t${t}.png`);
      await writeFile(file, png);
      files.push(file);
      const checks = frameChecks(stats, { real, blackShare: await blackShare(file).catch(() => 0), hasSubjects: subjects.length > 0 });
      frames.push({ time: t, file, sha256: createHash('sha256').update(png).digest('hex'), checks, pass: checks.every((c) => c.pass) });
      const captions = renderer.scene.captions;
      const captionY = captions ? CAPTION_Y[captions.placement ?? 'lower'] : undefined;
      const report = framingReport(Number(t.toFixed(3)), await renderer.framing(i / fps), captionY);
      if (report) framing.push(report);
    }
    const framingWarnings = framing.flatMap((f) => (f.warning ? [f.warning] : []));
    const pass = frames.every((f) => f.pass);
    await writeQuality(projectId, { sceneHash: hash, real, frames, pass, createdAt: new Date().toISOString() });
    const failing = frames.filter((f) => !f.pass).map((f) => ({ time: f.time, file: f.file, checks: f.checks.filter((c) => !c.pass) }));
    return {
      files,
      webglRenderer: renderer.webglRenderer,
      ...(renderer.warning ? { warning: renderer.warning } : {}),
      framing,
      ...(framingWarnings.length ? { framingWarnings } : {}),
      gated,
      quality: { pass, real, failing },
    };
  } finally {
    await renderer.close();
  }
}
