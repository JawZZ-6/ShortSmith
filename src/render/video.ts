import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { resolveProjectFile } from '../scene/validate.ts';
import { openRenderer, type OutputChoice } from './browser.ts';
import { startEncoder } from './encode.ts';
import { planCues } from '../sfx/cues.ts';
import { readSfx } from '../sfx/library.ts';
import { projectStyle } from '../style/store.ts';

export interface RenderResult {
  file: string;
  durationSec: number;
  webglRenderer: string;
  warning?: string;
  /** True for a draft render (out/draft.mp4). */
  draft?: boolean;
  width: number;
  height: number;
  fps: number;
}

export interface RenderOptions {
  /** Half resolution, 15 fps, no motion blur, written to out/draft.mp4 (final.mp4 is never touched). */
  draft?: boolean;
  /** The final's resolution and frame rate (default: the scene's own format). */
  output?: OutputChoice;
}

const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** Renames with retries: on Windows a player or antivirus can briefly hold the target open. */
async function replaceFile(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (!LOCKED.has(code)) throw err;
      if (attempt >= 5) {
        throw new Error(
          `The video rendered, but ${to} could not be replaced (${code}): it is probably open in a video player. ` +
            `Close ${path.basename(to)} and render again, or use the finished file ${from}.`,
        );
      }
      await new Promise((r) => setTimeout(r, 150 * 2 ** attempt));
    }
  }
}

/**
 * Renders the project's scene to out/final.mp4. Frames go to ffmpeg as they are drawn; the file is written as
 * out/final.partial.mp4 and renamed only on success, so a failed or interrupted render never leaves a final.mp4.
 */
export async function renderVideo(
  projectId: string,
  onProgress?: (done: number, total: number) => void,
  opts: RenderOptions = {},
): Promise<RenderResult> {
  const outDir = path.join(projectDir(projectId), 'out');
  const base = opts.draft ? 'draft' : 'final';
  const finalFile = path.join(outDir, `${base}.mp4`);
  const partial = path.join(outDir, `${base}.partial.mp4`);
  await mkdir(outDir, { recursive: true });
  await rm(partial, { force: true });

  const renderer = await openRenderer(projectId, { draft: opts.draft, output: opts.output });
  const { scene } = renderer;
  const { fps, duration } = scene.format;
  const total = Math.round(duration * fps);
  const durationSec = total / fps;
  const audio = scene.audio;
  let effects: { file: string; gainDb: number; delaySec: number; loop?: boolean }[] = [];
  try {
    const plan = planCues(scene, renderer.physics, await projectStyle(projectId));
    effects = await Promise.all([
      ...plan.cues.filter((c) => c.at < durationSec).map(async (c) => ({ file: (await readSfx(c.sound)).file, gainDb: c.gainDb, delaySec: c.at })),
      ...(plan.ambience ? [readSfx(plan.ambience.sound).then((r) => ({ file: r.file, gainDb: plan.ambience!.gainDb, delaySec: 0, loop: true }))] : []),
    ]);
  } catch (err) {
    await renderer.close();
    throw err;
  }
  const encoder = startEncoder({
    output: partial,
    fps,
    durationSec,
    narrationFile: audio?.narration ? resolveProjectFile(projectId, audio.narration) : undefined,
    music: audio?.music ? { file: resolveProjectFile(projectId, audio.music.file), gain: audio.music.gain } : undefined,
    effects,
  });

  try {
    for (let i = 0; i < total; i++) {
      await encoder.write(await renderer.frame(i));
      onProgress?.(i + 1, total);
    }
    await encoder.finish();
    await stat(partial);
  } catch (err) {
    await encoder.abort();
    await rm(partial, { force: true, maxRetries: 5, retryDelay: 100 });
    throw err;
  } finally {
    await renderer.close();
  }
  // The encode is complete; from here on never delete it.
  await replaceFile(partial, finalFile);
  return {
    file: finalFile,
    durationSec,
    width: scene.format.width,
    height: scene.format.height,
    fps,
    webglRenderer: renderer.webglRenderer,
    ...(opts.draft ? { draft: true } : {}),
    ...(renderer.warning ? { warning: renderer.warning } : {}),
  };
}
