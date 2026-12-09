// @gpu — renders real frames in headless Chromium and encodes with ffmpeg.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { holdOpenExclusive } from '../helpers/lock.ts';
import path from 'node:path';
import { renderVideo } from '../../src/render/video.ts';
import { audioFilterGraph } from '../../src/render/encode.ts';
import { projectDir } from '../../src/config.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { meanVolume, probe, writeSine } from '../helpers/media.ts';

describe('audioFilterGraph', () => {
  it('ducks music under the narration with sidechaincompress', () => {
    const g = audioFilterGraph({ durationSec: 2, narration: true, music: { gain: -18 } });
    expect(g).toContain('sidechaincompress');
    expect(g).toContain('volume=-18dB');
    expect(g).toMatch(/\[aout\]$/);
  });
  it('passes narration through, padded and trimmed to the video length', () => {
    const g = audioFilterGraph({ durationSec: 2, narration: true });
    expect(g).not.toContain('sidechaincompress');
    expect(g).toContain('atrim=0:2');
  });
  it('makes a silent track when there is no audio', () => {
    expect(audioFilterGraph({ durationSec: 2 })).toContain('anullsrc');
  });
});

describe('renderVideo', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('video');
  });
  afterEach(async () => {
    await ws.cleanup();
  });

  it('writes out/final.mp4: 1080×1920, 30 fps, h264 yuv420p, 2 s, with a silent AAC track; reports progress', async () => {
    const id = await makeProject(basicScene(), 'video plain');
    const calls: [number, number][] = [];
    const res = await renderVideo(id, (done, total) => calls.push([done, total]));
    expect(res.file).toBe(path.join(projectDir(id), 'out', 'final.mp4'));
    expect(res.webglRenderer).toMatch(/\S/);
    const p = probe(res.file);
    const v = p.streams.find((s) => s.codec_type === 'video')!;
    expect(v).toMatchObject({ codec_name: 'h264', width: 1080, height: 1920, r_frame_rate: '30/1', pix_fmt: 'yuv420p' });
    expect(Number(p.format.duration)).toBeCloseTo(2.0, 1);
    expect(Math.abs(Number(p.format.duration) - 2)).toBeLessThanOrEqual(0.05);
    expect(p.streams.some((s) => s.codec_type === 'audio' && s.codec_name === 'aac')).toBe(true);
    expect(calls.at(-1)).toEqual([60, 60]);
    expect(calls.every(([, total]) => total === 60)).toBe(true);
    expect(res.durationSec).toBeCloseTo(2, 1);
    expect(existsSync(path.join(projectDir(id), 'out', 'final.partial.mp4'))).toBe(false);
  });

  it('mixes narration and ducked music into an AAC track', async () => {
    const scene = basicScene();
    scene.audio = { narration: 'audio/narration.wav', music: { file: 'audio/music.wav', gain: -18 } };
    const id = await makeProject(scene, 'video audio');
    writeSine(path.join(projectDir(id), 'audio', 'narration.wav'), 1, 440); // ends a second before the video
    writeSine(path.join(projectDir(id), 'audio', 'music.wav'), 0.7, 220); // shorter than the video: loops
    const res = await renderVideo(id);
    const p = probe(res.file);
    expect(p.streams.filter((s) => s.codec_type === 'audio').map((s) => s.codec_name)).toEqual(['aac']);
    expect(Math.abs(Number(p.format.duration) - 2)).toBeLessThanOrEqual(0.05);
    // After the narration ends the music must still be audible (not cut off with the voice).
    expect(meanVolume(res.file, 1.3, 0.5)).toBeGreaterThan(-45);
  });

  it.skipIf(process.platform !== 'win32')(
    'keeps the finished encode as final.partial.mp4 when final.mp4 is locked by another program',
    async () => {
      const id = await makeProject(basicScene(), 'video locked');
      const out = path.join(projectDir(id), 'out');
      await mkdir(out, { recursive: true });
      const finalFile = path.join(out, 'final.mp4');
      await writeFile(finalFile, 'old render');
      const holder = holdOpenExclusive(finalFile, 25);
      try {
        await holder.ready;
        await expect(renderVideo(id)).rejects.toThrow(/close final\.mp4/i);
        expect(existsSync(path.join(out, 'final.partial.mp4'))).toBe(true);
      } finally {
        holder.kill();
      }
    },
  );

  it('a draft render writes out/draft.mp4 at 540×960 and 15 fps, and leaves final.mp4 alone', async () => {
    const id = await makeProject(basicScene(), 'video draft');
    const calls: [number, number][] = [];
    const res = await renderVideo(id, (done, total) => calls.push([done, total]), { draft: true });
    expect(res.file).toBe(path.join(projectDir(id), 'out', 'draft.mp4'));
    expect(res.draft).toBe(true);
    const p = probe(res.file);
    const v = p.streams.find((s) => s.codec_type === 'video')!;
    expect(v).toMatchObject({ width: 540, height: 960, r_frame_rate: '15/1' });
    expect(Math.abs(Number(p.format.duration) - 2)).toBeLessThanOrEqual(0.1);
    expect(calls.at(-1)).toEqual([30, 30]);
    expect(existsSync(path.join(projectDir(id), 'out', 'final.mp4'))).toBe(false);
    expect(existsSync(path.join(projectDir(id), 'out', 'draft.partial.mp4'))).toBe(false);
  });

  it('leaves no final.mp4 or final.partial.mp4 when rendering fails at frame 30, and rethrows', async () => {
    const id = await makeProject(basicScene(), 'video fail');
    const boom = new Error('boom at frame 30');
    await expect(
      renderVideo(id, (done) => {
        if (done === 30) throw boom;
      }),
    ).rejects.toBe(boom);
    expect(existsSync(path.join(projectDir(id), 'out', 'final.mp4'))).toBe(false);
    expect(existsSync(path.join(projectDir(id), 'out', 'final.partial.mp4'))).toBe(false);
  });
});
