import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { openRenderer } from './browser.ts';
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
}

/** Renders one PNG per time (seconds) into previews/t<seconds>.png. */
export async function previewFrames(projectId: string, times: number[]): Promise<PreviewResult> {
  if (times.length === 0) throw new Error('Give at least one time');
  const renderer = await openRenderer(projectId);
  try {
    const { fps, duration } = renderer.scene.format;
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
    for (const t of times) {
      const i = Math.min(Math.round(t * fps), last);
      const png = await renderer.frame(i);
      const file = path.join(dir, `t${Number(t.toFixed(3))}.png`);
      await writeFile(file, png);
      files.push(file);
      const captions = renderer.scene.captions;
      const captionY = captions ? CAPTION_Y[captions.placement ?? 'lower'] : undefined;
      const report = framingReport(Number(t.toFixed(3)), await renderer.framing(i / fps), captionY);
      if (report) framing.push(report);
    }
    const framingWarnings = framing.flatMap((f) => (f.warning ? [f.warning] : []));
    return {
      files,
      webglRenderer: renderer.webglRenderer,
      ...(renderer.warning ? { warning: renderer.warning } : {}),
      framing,
      ...(framingWarnings.length ? { framingWarnings } : {}),
    };
  } finally {
    await renderer.close();
  }
}
