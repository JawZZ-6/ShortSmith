// @gpu — characters are built and retargeted in the bakery page (headless Chromium).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CHARACTER_CLIPS, importCharacter, retargetAsset } from '../../src/assets/character.ts';
import { importFile } from '../../src/assets/import-file.ts';
import { readAsset } from '../../src/library/read.ts';
import { evaluateScene } from '../../src/runtime/evaluate.ts';
import { SceneSchema } from '../../src/scene/schema.ts';
import { basicScene, makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { validateScene } from '../../src/scene/validate.ts';

function glbJson(buf: Buffer): { nodes: { name?: string }[]; skins?: { joints: number[] }[]; animations?: { name: string }[] } {
  const len = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}

/** Largest rotation (degrees) away from identity in an animation channel of a GLB: proof a clip really moves a bone. */
function channelSwingDeg(buf: Buffer, clip: string, node: string): number {
  const len = buf.readUInt32LE(12);
  const j = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
  const bin = buf.subarray(20 + len + 8);
  const anim = j.animations.find((a: { name: string }) => a.name === clip);
  const ch = anim.channels.find((c: { target: { node: number; path: string } }) => j.nodes[c.target.node].name === node && c.target.path === 'rotation');
  if (!ch) return 0;
  const acc = j.accessors[anim.samplers[ch.sampler].output];
  const view = j.bufferViews[acc.bufferView];
  const f = new Float32Array(bin.buffer.slice(bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0), bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0) + acc.count * 16));
  let max = 0;
  for (let i = 0; i < acc.count; i++) max = Math.max(max, (2 * Math.acos(Math.min(1, Math.abs(f[i * 4 + 3]))) * 180) / Math.PI);
  return max;
}

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeAll(async () => {
  ws = await setupWorkspace('character');
});
afterAll(async () => {
  await ws.cleanup();
});

describe('procedural rigged characters', () => {
  it('builds a skinned Mixamo-named character with Idle, Walk, Run, Jump and Wave, at its height, with measured strides', async () => {
    const meta = await importCharacter({ name: 'Runner', tags: ['person'], heightM: 1.75, seed: 3 });
    expect(meta.kind).toBe('object');
    expect(meta.source).toBe('procedural');
    expect(meta.animations).toEqual(expect.arrayContaining(['Idle', 'Walk', 'Run', 'Jump', 'Wave']));
    expect(meta.stats!.height_m).toBeGreaterThan(1.7);
    expect(meta.stats!.height_m).toBeLessThan(1.8);
    const c = meta.character!;
    expect(c.rig).toBe('mixamo');
    expect(c.bones).toEqual(expect.arrayContaining(['mixamorigHips', 'mixamorigLeftUpLeg', 'mixamorigRightHand', 'mixamorigHead']));
    expect(c.clips.Walk.strideM).toBeGreaterThan(0.8);
    expect(c.clips.Walk.strideM).toBeLessThan(2.2);
    expect(c.clips.Run.strideM).toBeGreaterThan(c.clips.Walk.strideM!);
    expect(c.clips.Run.durationSec).toBeLessThan(c.clips.Walk.durationSec);

    const { modelPath } = await readAsset(meta.id);
    const json = glbJson(await readFile(modelPath));
    expect(json.skins?.length).toBe(1);
    const joints = json.skins![0].joints.map((j) => json.nodes[j].name);
    expect(joints).toEqual(expect.arrayContaining(['mixamorigHips', 'mixamorigLeftUpLeg', 'mixamorigSpine2']));
    expect(json.animations!.map((a) => a.name).sort()).toEqual([...CHARACTER_CLIPS].sort());
  }, 90_000);

  it('has acting clips that really move the right bones', async () => {
    const meta = await importCharacter({ name: 'Actor', tags: [], seed: 4 });
    const glb = await readFile((await readAsset(meta.id)).modelPath);
    expect(meta.character!.clips.Talk.durationSec).toBe(3);
    expect(channelSwingDeg(glb, 'Point', 'mixamorigRightArm')).toBeGreaterThan(110); // standing is about 82
    expect(channelSwingDeg(glb, 'Eat', 'mixamorigRightForeArm')).toBeGreaterThan(90);
    expect(channelSwingDeg(glb, 'Nod', 'mixamorigHead')).toBeGreaterThan(10);
    expect(channelSwingDeg(glb, 'PickUp', 'mixamorigLeftUpLeg')).toBeGreaterThan(40);
    expect(channelSwingDeg(glb, 'Talk', 'mixamorigRightForeArm')).toBeGreaterThan(20);
    expect(channelSwingDeg(glb, 'LookAround', 'mixamorigHead')).toBeGreaterThan(30);
  }, 90_000);

  it('builds cartoon and alien styles at the asked height (the big head and antennae count)', async () => {
    const alien = await importCharacter({ name: 'Captain', tags: ['alien'], style: 'alien', heightM: 1.5, seed: 2 });
    expect(alien.stats!.height_m).toBeGreaterThan(1.42);
    expect(alien.stats!.height_m).toBeLessThan(1.56);
    expect(alien.animations).toContain('Float');
    const cartoon = await importCharacter({ name: 'Kid', tags: [], style: 'cartoon', heightM: 1.2, seed: 2 });
    expect(cartoon.stats!.height_m).toBeGreaterThan(1.12);
    expect(cartoon.stats!.height_m).toBeLessThan(1.26);
    const human = await importCharacter({ name: 'Kid', tags: [], heightM: 1.2, seed: 2 });
    const hash = async (id: string) => createHash('sha256').update(await readFile((await readAsset(id)).modelPath)).digest('hex');
    expect(await hash(cartoon.id)).not.toBe(await hash(human.id));
  }, 120_000);

  it('is deterministic: the same parameters give the same model', async () => {
    const a = await importCharacter({ name: 'Twin', tags: [], heightM: 1.6, seed: 9 });
    const b = await importCharacter({ name: 'Twin', tags: [], heightM: 1.6, seed: 9 });
    const hash = async (id: string) => createHash('sha256').update(await readFile((await readAsset(id)).modelPath)).digest('hex');
    expect(await hash(a.id)).toBe(await hash(b.id));
    const c = await importCharacter({ name: 'Other', tags: [], heightM: 1.6, seed: 10 });
    expect(await hash(c.id)).not.toBe(await hash(a.id));
  }, 120_000);

  it('retargets a clip from one character onto another rig of a different size', async () => {
    const src = await importCharacter({ name: 'Source', tags: [], heightM: 1.8, seed: 1 });
    const dst = await importCharacter({ name: 'Child', tags: [], heightM: 1.2, seed: 2, build: 'slim' });
    const out = await retargetAsset({ sourceId: src.id, targetId: dst.id, clips: ['Walk'], name: 'Child walking' });
    expect(out.animations).toContain('Walk');
    // The copied Walk really moves the legs (not the rest pose).
    const glb = await readFile((await readAsset(out.id)).modelPath);
    expect(channelSwingDeg(glb, 'Walk', 'mixamorigLeftUpLeg')).toBeGreaterThan(15);
    expect(out.stats!.height_m).toBeCloseTo(dst.stats!.height_m, 1);
    // The stride scales with the leg length.
    expect(out.character!.clips.Walk.strideM!).toBeLessThan(src.character!.clips.Walk.strideM!);
    expect(out.character!.clips.Walk.strideM!).toBeGreaterThan(0.3);
    await expect(retargetAsset({ sourceId: src.id, targetId: dst.id, clips: ['Moonwalk'], name: 'x' })).rejects.toThrow(/Moonwalk/);
  }, 120_000);
});

describe('animation timing (matchSpeed, then)', () => {
  const scene = (animation: unknown) =>
    SceneSchema.parse({
      ...basicScene(),
      format: { width: 1080, height: 1920, fps: 30, duration: 8 },
      objects: [
        {
          id: 'hero',
          asset: 'lib:box-01',
          transform: { position: [0, 0, 0] },
          motion: [{ type: 'path', points: [[0, 0, 0], [0, 0, -6]], from: 1, to: 5, ease: 'linear' }],
          animation,
        },
      ],
      camera: [{ shot: 's1', from: 0, to: 8, type: 'static', position: [0, 1, 4], lookAt: [0, 1, 0] }],
    });
  const ctx = { clips: { hero: { Walk: { duration: 1, strideM: 1.5 }, Idle: { duration: 2 }, Wave: { duration: 2 } } } };
  const clipsAt = (s: ReturnType<typeof scene>, t: number) => evaluateScene(s, t, ctx).objects.hero.clips!;

  it('matchSpeed: clip time = distance travelled / strideM × duration, looping', () => {
    const s = scene({ clip: 'Walk', matchSpeed: true });
    // 6 m in 4 s = 1.5 m/s: one stride (1.5 m) per second, so one Walk cycle per second.
    expect(clipsAt(s, 0.5)).toEqual([{ clip: 'Walk', time: 0, weight: 1 }]); // not moving yet
    const at = (t: number) => clipsAt(s, t)[0].time;
    expect(at(1.25)).toBeCloseTo(0.25, 2);
    expect(at(3.4)).toBeCloseTo(0.4, 2); // 2.4 cycles → 0.4
    expect(at(6)).toBeCloseTo(at(5), 5); // stopped: the feet stop too
  });

  it('speed scales plain clip time; then switches clips with a short crossfade', () => {
    const s = scene({ clip: 'Idle', speed: 0.5, then: [{ clip: 'Wave', at: 6 }] });
    expect(clipsAt(s, 3)).toEqual([{ clip: 'Idle', time: 1.5, weight: 1 }]);
    const mid = clipsAt(s, 6.1);
    expect(mid.map((c) => c.clip)).toEqual(['Idle', 'Wave']);
    expect(mid[0].weight + mid[1].weight).toBeCloseTo(1, 5);
    expect(mid[1].weight).toBeGreaterThan(0);
    expect(mid[1].weight).toBeLessThan(1);
    expect(clipsAt(s, 7)).toEqual([{ clip: 'Wave', time: 1, weight: 1 }]);
  });
});

describe('validating character animation', () => {
  it('needs a path and a measured stride for matchSpeed, and every then-clip to exist', async () => {
    const meta = await importCharacter({ name: 'Walker', tags: [], seed: 4 });
    const scene = (o: Record<string, unknown>) => {
      const s = basicScene() as any;
      s.objects = [...s.objects, { id: 'p', asset: `lib:${meta.id}`, transform: { position: [0, 0, 0] }, ...o }];
      return s;
    };
    const path = [{ type: 'path', points: [[0, 0, 0], [0, 0, -3]], from: 0, to: 1.2, orient: true }];
    const ok = await validateScene(await makeProject(scene({ motion: path, animation: { clip: 'Walk', matchSpeed: true, then: [{ clip: 'Wave', at: 1.4 }] } })));
    expect(ok.errors).toEqual([]);
    const noPath = await validateScene(await makeProject(scene({ animation: { clip: 'Walk', matchSpeed: true } })));
    expect(noPath.errors.map((e) => e.path)).toContain('objects[1].animation.matchSpeed');
    const noStride = await validateScene(await makeProject(scene({ motion: path, animation: { clip: 'Wave', matchSpeed: true } })));
    expect(noStride.errors.find((e) => e.path === 'objects[1].animation.matchSpeed')?.message).toMatch(/stride/);
    const badThen = await validateScene(await makeProject(scene({ animation: { clip: 'Idle', then: [{ clip: 'Moonwalk', at: 1 }] } })));
    expect(badThen.errors.find((e) => e.path === 'objects[1].animation.then[0].clip')?.message).toMatch(/Moonwalk/);
    const same = await validateScene(await makeProject(scene({ animation: { clip: 'Idle', then: [{ clip: 'Idle', at: 1, speed: 2 }] } })));
    expect(same.errors.find((e) => e.path === 'objects[1].animation.then[0].clip')?.message).toMatch(/same clip/);
  }, 90_000);
});

/** A copy of a GLB with its node and clip names changed (JSON chunk rewritten, padded to 4 bytes). */
function renameGlb(buf: Buffer, nodeName: (n: string) => string, clipName: (n: string) => string): Buffer {
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
  for (const n of json.nodes) if (n.name) n.name = nodeName(n.name);
  for (const a of json.animations ?? []) a.name = clipName(a.name);
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4) text += ' ';
  const chunk = Buffer.from(text, 'utf8');
  const rest = buf.subarray(20 + len);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + chunk.length + rest.length, 8);
  head.writeUInt32LE(chunk.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, chunk, rest]);
}

describe('retargeting imported Mixamo-style rigs', () => {
  it('names generic clips after the file, matches mixamorig2 bone names, and refuses rigs with other bone names', async () => {
    const hero = await importCharacter({ name: 'Hero', tags: [], seed: 31 });
    const glb = await readFile((await readAsset(hero.id)).modelPath);
    const dir = path.join(ws.home, 'Downloads');
    await mkdir(dir, { recursive: true });
    // A Mixamo download: bones "mixamorig2…", every clip called "mixamo.com".
    const walking = path.join(dir, 'Walking.glb');
    await writeFile(walking, renameGlb(glb, (n) => n.replace(/^mixamorig/, 'mixamorig2'), () => 'mixamo.com'));
    const imported = await importFile({ path: walking, name: 'Walking source', tags: [], license: 'Mixamo' });
    expect(imported.animations).toEqual(CHARACTER_CLIPS.map((_, i) => (i ? `Walking ${i + 1}` : 'Walking')));
    const out = await retargetAsset({ sourceId: imported.id, targetId: hero.id, clips: ['Walking 2'], name: 'Hero walking' });
    expect(out.animations).toContain('Walking 2');
    const moved = await readFile((await readAsset(out.id)).modelPath);
    expect(channelSwingDeg(moved, 'Walking 2', 'mixamorigLeftUpLeg')).toBeGreaterThan(15);
    expect(out.character!.clips['Walking 2'].durationSec).toBeGreaterThan(0.5);
    // A rig with other bone names: a clear error, not a frozen T-pose.
    const other = path.join(dir, 'Robot.glb');
    await writeFile(other, renameGlb(glb, (n) => n.replace(/^mixamorig/, 'Bone_'), (n) => n));
    const robot = await importFile({ path: other, name: 'Robot', tags: [], license: 'CC0-1.0' });
    await expect(retargetAsset({ sourceId: imported.id, targetId: robot.id, clips: ['Walking'], name: 'x' })).rejects.toThrow(/Mixamo bone names/);
  }, 180_000);
});

describe('holds (attach) and the motion test', () => {
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  it('a held object rides on the hand bone; a hanging character puts its hand on the holder', async () => {
    const { openRenderer } = await import('../../src/render/browser.ts');
    const meta = await importCharacter({ name: 'Holder', tags: [], seed: 2 });
    const s = basicScene() as any;
    s.format.duration = 3;
    s.objects = [
      { id: 'kid', asset: `lib:${meta.id}`, transform: { position: [0, 0, 0] }, animation: { clip: 'Wave' } },
      { id: 'box', asset: 'lib:box-01', transform: { position: [2, 0, 0], scale: 0.1 }, attach: [{ to: 'kid', node: 'mixamorigRightHand', from: 1 }] },
      { id: 'hanger', asset: `lib:${meta.id}`, transform: { position: [-2, 0, 0], scale: 0.5 }, animation: { clip: 'Idle' },
        attach: [{ to: 'box', childNode: 'mixamorigLeftHand', from: 0 }] },
    ];
    s.camera = [{ shot: 's1', from: 0, to: 3, type: 'static', position: [0, 1.2, 4], lookAt: [0, 1, 0], fov: 40 }];
    const id = await makeProject(s);
    expect((await validateScene(id)).errors).toEqual([]);
    const r = await openRenderer(id);
    try {
      const q = [{ object: 'box' }, { object: 'kid', node: 'mixamorigRightHand' }, { object: 'hanger', node: 'mixamorigLeftHand' }];
      const [boxBefore] = await r.inspect(0.5, q);
      expect(dist(boxBefore, [2, 0, 0])).toBeLessThan(1e-3);
      const [box1, hand1, hang1] = await r.inspect(1.2, q);
      const [box2, hand2, hang2] = await r.inspect(1.8, q);
      expect(dist(box1, hand1)).toBeLessThan(1e-3);
      expect(dist(box2, hand2)).toBeLessThan(1e-3);
      expect(dist(box1, box2)).toBeGreaterThan(0.02); // the wave carries it
      expect(dist(hang1, box1)).toBeLessThan(1e-3);
      expect(dist(hang2, box2)).toBeLessThan(1e-3);
    } finally {
      await r.close();
    }
  }, 120_000);

  it('validation names unknown nodes (with suggestions), overlapping holds, loops and held physics bodies', async () => {
    const meta = await importCharacter({ name: 'Grabber', tags: [], seed: 3 });
    const s = basicScene() as any;
    s.objects = [
      { id: 'kid', asset: `lib:${meta.id}`, transform: { position: [0, 0, 0] }, animation: { clip: 'Idle' } },
      { id: 'box', asset: 'lib:box-01', transform: { position: [0, 0, 0] }, attach: [
        { to: 'kid', node: 'RightHand', from: 0, until: 1.5 },
        { to: 'kid', node: 'mixamorigLeftHand', from: 1 },
      ] },
      { id: 'a', asset: 'lib:box-01', transform: { position: [0, 0, 0] }, attach: [{ to: 'b', from: 0 }] },
      { id: 'b', asset: 'lib:box-01', transform: { position: [0, 0, 0] }, attach: [{ to: 'a', from: 0 }] },
    ];
    const res = await validateScene(await makeProject(s));
    const msg = (p: string) => res.errors.find((e) => e.path === p)?.message ?? '';
    expect(msg('objects[1].attach[0].node')).toMatch(/no node "RightHand".*mixamorigRightHand/);
    expect(msg('objects[1].attach[1].from')).toMatch(/overlaps/);
    expect(res.errors.some((e) => /loop of holds/.test(e.message))).toBe(true);
  }, 90_000);

  it('the contact sheet renders a motion test strip for each animated model', async () => {
    const { withBakery } = await import('../../src/assets/bakery.ts');
    const meta = await importCharacter({ name: 'Mover', tags: [], seed: 5 });
    const { modelPath } = await readAsset(meta.id);
    const bytes = await readFile(modelPath);
    const strip = await withBakery((b) => b.motionStrip(bytes));
    expect(strip.clips.map((c) => c.name)).toEqual(['Idle', 'Walk', 'Run', 'Jump']);
    expect(strip.allClips).toBe(CHARACTER_CLIPS.length);
    expect(strip.clips.every((c) => c.longestFreezeSec < 1.5)).toBe(true); // its clips never freeze
    expect(strip.png.readUInt32BE(16)).toBe(6 * 220); // width: six frames
    expect(strip.png.readUInt32BE(20)).toBe(5 * (220 + 26)); // turntable + four clip rows
    // The clips the shots need, in that order; the acting clips never freeze either.
    const acting = await withBakery((b) => b.motionStrip(bytes, { clips: ['Float', 'Sniff', 'Eat', 'Talk', 'LookAround', 'Nope'] }));
    expect(acting.clips.map((c) => c.name)).toEqual(['Float', 'Sniff', 'Eat', 'Talk', 'LookAround']);
    expect(acting.clips.every((c) => c.longestFreezeSec < 1.5), JSON.stringify(acting.clips)).toBe(true);
  }, 90_000);
});
