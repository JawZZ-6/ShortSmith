import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { synthesize, encodeWav, SEED_SOUNDS } from '../../src/sfx/synth.ts';
import { ensureSeedSfx, importSfx, readSfx, searchSfx, sfxDir } from '../../src/sfx/library.ts';
import { planCues, resolveSound } from '../../src/sfx/cues.ts';
import { audioFilterGraph } from '../../src/render/encode.ts';
import { SceneSchema } from '../../src/scene/schema.ts';
import { validateScene } from '../../src/scene/validate.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import type { PhysicsBake } from '../../src/physics/track.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { writeSine } from '../helpers/media.ts';

const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('synthesize', () => {
  it('is deterministic for a kind and seed, different for another seed, and peaks below 0 dBFS', () => {
    for (const kind of SEED_SOUNDS.map((s) => s.id)) {
      const a = synthesize(kind, 1);
      const b = synthesize(kind, 1);
      expect(a.length, kind).toBeGreaterThan(48000 * 0.05);
      expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer)), kind).toBe(true);
      const p = peak(a);
      expect(p, kind).toBeLessThan(1);
      expect(p, kind).toBeGreaterThan(0.3);
      expect(a.every(Number.isFinite), kind).toBe(true);
    }
    expect(Buffer.from(synthesize('impact-wood', 1).buffer).equals(Buffer.from(synthesize('impact-wood', 2).buffer))).toBe(false);
  });

  it('ambience beds are long enough to loop (8 s)', () => {
    expect(synthesize('ambience-wind', 1).length).toBe(8 * 48000);
  });

  it('encodeWav writes a 16-bit mono 48 kHz RIFF file', () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -0.5, 1]));
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.readUInt16LE(22)).toBe(1); // channels
    expect(wav.readUInt32LE(24)).toBe(48000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.length).toBe(44 + 8);
  });
});

describe('SFX library', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('sfx');
  });
  afterEach(async () => {
    await ws.cleanup();
  });

  it('installs the CC0 seed pack once and finds impacts', async () => {
    await ensureSeedSfx();
    const meta = JSON.parse(await readFile(path.join(sfxDir(), 'impact-wood', 'meta.json'), 'utf8'));
    expect(meta).toMatchObject({ id: 'impact-wood', category: 'impact', license: 'CC0-1.0', source: 'shortsmith' });
    const hits = await searchSfx({ query: 'impact' });
    expect(hits.map((h) => h.id)).toEqual(expect.arrayContaining(['impact-soft', 'impact-wood', 'impact-heavy']));
    expect(hits.every((h) => h.category === 'impact')).toBe(true);
    expect((await searchSfx({ query: '', category: 'ambience' })).map((h) => h.id).sort()).toEqual(['ambience-room', 'ambience-water', 'ambience-wind']);
    // A user's edit of a seed sound is kept.
    await writeFile(path.join(sfxDir(), 'pop', 'meta.json'), JSON.stringify({ ...meta, id: 'pop', name: 'my pop', category: 'pop' }));
    await ensureSeedSfx();
    expect((await readSfx('pop')).meta.name).toBe('my pop');
  });

  it('imports a user sound as a 48 kHz WAV with its licence, and refuses a relative path or unknown type', async () => {
    const src = path.join(ws.home, 'downloads', 'thud.wav');
    writeSine(src, 0.4, 120);
    const meta = await importSfx({ path: src, name: 'Big Thud', tags: ['kenney'], category: 'impact', license: 'CC0-1.0', sourceUrl: 'https://kenney.nl/assets/impact-sounds' });
    expect(meta).toMatchObject({ id: 'big-thud', source: 'import', license: 'CC0-1.0' });
    expect(meta.durationSec).toBeCloseTo(0.4, 1);
    expect(existsSync((await readSfx('big-thud')).file)).toBe(true);
    expect((await searchSfx({ query: 'thud' }))[0].id).toBe('big-thud');
    await expect(importSfx({ path: 'thud.wav', name: 'x', tags: [], category: 'impact', license: 'CC0-1.0' })).rejects.toThrow(/absolute/);
    const txt = path.join(ws.home, 'notes.txt');
    await writeFile(txt, 'hi');
    await expect(importSfx({ path: txt, name: 'x', tags: [], category: 'impact', license: 'CC0-1.0' })).rejects.toThrow(/\.wav/);
  });

  it('validate_scene rejects unknown sounds and shots, cues outside the video, and impacts without physics', async () => {
    const scene = basicScene();
    scene.audio = {
      sfx: [{ sound: 'no-such-sound', at: 0.5 }, { sound: 'whoosh', atShot: 'zz' }, { sound: 'pop', at: 99 }],
      impacts: {},
    };
    const id = await makeProject(scene, 'sfx invalid');
    const res = await validateScene(id);
    expect(res.ok).toBe(false);
    const paths = res.errors.map((e) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['audio.sfx[0].sound', 'audio.sfx[1].atShot', 'audio.sfx[2].at', 'audio.impacts']));
    expect(res.errors.find((e) => e.path === 'audio.sfx[0].sound')!.message).toMatch(/sfx_search/);
  });

  it('validate_scene accepts roles, ids, ambience and shot cues', async () => {
    const scene = basicScene();
    scene.audio = { sfx: [{ sound: 'whoosh', atShot: scene.camera[0].shot }, { sound: 'ding', at: 1 }], ambience: { sound: 'ambience-wind' } };
    const id = await makeProject(scene, 'sfx valid');
    expect(await validateScene(id)).toMatchObject({ ok: true, errors: [] });
  });
});

const contact = (t: number, speed: number, a = 'ball', b = 'ground') => ({ t, a, b, speed });
const bake = (contacts: ReturnType<typeof contact>[]): PhysicsBake =>
  ({ version: 1, engine: 'test', fps: 30, frames: 60, tracks: {}, contacts, fellOut: [] }) as unknown as PhysicsBake;

function sceneWith(audio: unknown) {
  const s = basicScene();
  s.audio = audio;
  s.camera = [
    { shot: 'a', from: 0, to: 1, type: 'static', position: [0, 1, 3], lookAt: [0, 0, 0] },
    { shot: 'b', from: 1, to: 2, type: 'static', position: [0, 1, 3], lookAt: [0, 0, 0] },
  ];
  return SceneSchema.parse(s);
}

describe('planCues', () => {
  it('maps contact speed to gain (-18 dB at minSpeed, 0 dB at 10×), drops slow ones, merges near ones and caps at maxCues', () => {
    const scene = sceneWith({ impacts: { minSpeed: 0.5, maxCues: 2 } });
    const plan = planCues(
      scene,
      bake([contact(0.2, 0.3), contact(0.5, 0.5), contact(0.55, 5), contact(1.0, 6, 'box', 'ground'), contact(1.5, 50, 'box', 'ball')]),
      null,
    );
    // 0.3 m/s is below minSpeed; 0.5 and 0.55 are the same pair within 0.12 s (merged, keeping the louder);
    // 3 remain, capped to the 2 loudest, in time order.
    expect(plan.cues.map((c) => c.at)).toEqual([1.0, 1.5]);
    expect(plan.cues.every((c) => c.sound === 'impact-wood')).toBe(true);
    expect(plan.cues[0].gainDb).toBeCloseTo(0, 5); // 6 m/s > 10 × minSpeed: clamped
    expect(planCues(sceneWith({ impacts: { minSpeed: 0.5 } }), bake([contact(0.5, 5)]), null).cues[0].gainDb).toBeCloseTo(0, 5); // 10 ×
    const quiet = planCues(sceneWith({ impacts: { minSpeed: 0.5, gain: -3 } }), bake([contact(0.5, 0.5)]), null);
    expect(quiet.cues[0].gainDb).toBeCloseTo(-21, 5);
  });

  it('resolves atShot to the shot start (plus offset) and roles through the style', () => {
    const style = StyleSchema.parse({ name: 'x', sfx: { whoosh: 'whoosh-fast', ambience: 'ambience-wind' } });
    const plan = planCues(sceneWith({ sfx: [{ sound: 'whoosh', atShot: 'b', offset: -0.1, gain: -4 }, { sound: 'ding', at: 0.3 }], ambience: { sound: 'ambience' } }), null, style);
    expect(plan.cues).toEqual([
      { sound: 'ding', at: 0.3, gainDb: -6 },
      { sound: 'whoosh-fast', at: 0.9, gainDb: -4 },
    ]);
    expect(plan.ambience).toEqual({ sound: 'ambience-wind', gainDb: -24 });
    expect(resolveSound('impact', null)).toBe('impact-wood');
    expect(resolveSound('pop', style)).toBe('pop');
  });
});

describe('audioFilterGraph with an effects bus', () => {
  it('delays each cue, loops and trims the ambience, and ducks the effects lightly under the narration', () => {
    const g = audioFilterGraph({
      durationSec: 4,
      narration: true,
      music: { gain: -18 },
      effects: [
        { gainDb: -6, delaySec: 1.25 },
        { gainDb: -24, delaySec: 0, loop: true },
      ],
    });
    expect(g).toContain('adelay=delays=1250:all=1');
    expect(g).toContain('volume=-24dB');
    expect(g).toMatch(/atrim=0:4/);
    expect(g.match(/sidechaincompress/g)).toHaveLength(2);
    expect(g).toContain('ratio=3');
    expect(g).toContain('ratio=8');
    expect(g).toMatch(/\[aout\]$/);
  });

  it('works with effects alone', () => {
    const g = audioFilterGraph({ durationSec: 2, effects: [{ gainDb: 0, delaySec: 0.5 }] });
    expect(g).not.toContain('sidechaincompress');
    expect(g).not.toContain('anullsrc');
    expect(g).toContain('adelay=delays=500:all=1');
    expect(g).toMatch(/\[aout\]$/);
  });
});

describe('rendered sound (@gpu)', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeEach(async () => {
    ws = await setupWorkspace('sfx render');
  });
  afterEach(async () => {
    await ws.cleanup();
  });

  it('a cue is audible at its time and silence stays silent', async () => {
    const { renderVideo } = await import('../../src/render/video.ts');
    const { meanVolume } = await import('../helpers/media.ts');
    const scene = basicScene();
    scene.audio = { sfx: [{ sound: 'impact-heavy', at: 1.2, gain: 0 }] };
    const id = await makeProject(scene, 'sfx render');
    await mkdir(path.join(ws.home, 'x'), { recursive: true });
    const res = await renderVideo(id, undefined, { draft: true });
    expect(meanVolume(res.file, 1.2, 0.3)).toBeGreaterThan(-40);
    expect(meanVolume(res.file, 0.2, 0.6)).toBeLessThan(-70);
  });
});
