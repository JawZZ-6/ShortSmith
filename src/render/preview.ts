import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { openRenderer } from './browser.ts';

export interface PreviewResult {
  files: string[];
  webglRenderer: string;
  warning?: string;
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
    for (const t of times) {
      const png = await renderer.frame(Math.min(Math.round(t * fps), last));
      const file = path.join(dir, `t${Number(t.toFixed(3))}.png`);
      await writeFile(file, png);
      files.push(file);
    }
    return { files, webglRenderer: renderer.webglRenderer, ...(renderer.warning ? { warning: renderer.warning } : {}) };
  } finally {
    await renderer.close();
  }
}
