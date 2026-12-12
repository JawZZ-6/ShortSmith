import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAsset } from '../../src/library/read.ts';
import { findCanon, installWorld, worldStatus } from '../../src/world/install.ts';
import { WorldManifestSchema, type WorldManifest } from '../../src/world/manifest.ts';
import { RECIPE_VERSION, type runRecipe } from '../../src/world/recipe.ts';
import { sketchfabExtras, writeGlb } from '../helpers/glb.ts';
import { setupWorkspace } from '../helpers/workspace.ts';

const BIKE = 'https://sketchfab.com/3d-models/three-cylinder-naked-street-bike-0897a975845647919728095d117a6255';
const GARAGE = 'https://sketchfab.com/3d-models/garage-de7a8dd4309e461cbc99be85f928b480';
const RIG = {
  wheelbaseM: 1.43, wheelRadiusFront: 0.3, wheelRadiusRear: 0.3, axleFront: [0, 0.3, -0.715], axleRear: [0, 0.3, 0.715],
  steerAxis: { origin: [0, 0.9, -0.45], dir: [0, 0.91, 0.42] }, swingarmPivot: [0, 0.38, 0.16], forkTravelM: 0.12,
  points: { seat: [0, 0.82, 0.3], gripLeft: [-0.35, 1.05, -0.3], gripRight: [0.35, 1.05, -0.3], pegLeft: [-0.27, 0.32, 0.27], pegRight: [0.27, 0.32, 0.27] },
  groups: ['steer', 'forkSlider', 'wheelFront', 'swingarm', 'wheelRear'], maxLeanDeg: 50,
};

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let inbox: string;
let calls: string[];
const fake: typeof runRecipe = async (kind, input, map, outDir) => {
  calls.push(`${kind}:${path.basename(input)}`);
  await copyFile(input, path.join(outDir, 'model.glb'));
  const spots = (map as { spots?: Record<string, unknown> } | null)?.spots;
  return { glb: path.join(outDir, 'model.glb'), rig: kind === 'bike' ? (RIG as never) : null, triangles: 12, ...(spots ? { spots: spots as never } : {}) };
};
const sha = async (f: string) => createHash('sha256').update(await readFile(f)).digest('hex');

async function manifest(): Promise<WorldManifest> {
  const b = path.join(inbox, 'bike.glb');
  const g = path.join(inbox, 'garage (1).glb');
  return WorldManifestSchema.parse({
    version: 1,
    slots: [
      { id: 'bike-naked', kind: 'bike', recipe: 'bike', map: 'maps/bike-naked.json', source: BIKE, title: 'Three Cylinder Naked Street Bike', author: 'Jamie Hamel-Smith', license: 'CC-BY-4.0', sha256: await sha(b) },
      { id: 'garage', kind: 'set', recipe: 'static', source: GARAGE, title: 'Garage', author: 'Connections XR', license: 'CC-BY-4.0', sha256: await sha(g) },
      { id: 'prop-paddock-stand', kind: 'prop', recipe: 'static', source: 'https://sketchfab.com/3d-models/x-1', title: 'Stand', author: 'ROY', license: 'CC-BY-4.0', sha256: '0'.repeat(64) },
    ],
  });
}

beforeEach(async () => {
  ws = await setupWorkspace('world');
  inbox = path.join(ws.home, 'inbox');
  await writeGlb(path.join(inbox, 'bike.glb'), { extras: sketchfabExtras(BIKE), nodes: ['frame'] });
  await writeGlb(path.join(inbox, 'garage (1).glb'), { extras: sketchfabExtras(GARAGE), nodes: ['floor'] });
  calls = [];
});
afterEach(async () => {
  await ws.cleanup();
});

describe('installWorld', () => {
  it('installs ready slots under their slot ids as canon assets', async () => {
    const m = await manifest();
    const rep = await installWorld(inbox, { manifest: m, runner: fake });
    expect(rep.installed.sort()).toEqual(['bike-naked', 'garage']);
    const { meta, modelPath } = await readAsset('bike-naked');
    expect(meta.canon).toMatchObject({ slot: 'bike-naked', recipe: 'bike', recipeVersion: RECIPE_VERSION.bike, sourceSha: m.slots[0]!.sha256 });
    expect(meta.canon!.credit).toEqual({ title: 'Three Cylinder Naked Street Bike', author: 'Jamie Hamel-Smith', source: BIKE, license: 'CC-BY-4.0' });
    expect(meta.source).toBe('user');
    expect(meta.look).toBe('photoreal');
    expect(meta.license).toBe('CC-BY-4.0');
    expect(JSON.parse(await readFile(path.join(path.dirname(modelPath), 'rig.json'), 'utf8')).wheelbaseM).toBe(1.43);
    expect((await findCanon('garage'))?.id).toBe('garage');
  });

  it('a second run is a no-op', async () => {
    const m = await manifest();
    await installWorld(inbox, { manifest: m, runner: fake });
    calls = [];
    const rep = await installWorld(inbox, { manifest: m, runner: fake });
    expect(calls).toEqual([]);
    expect(rep.installed).toEqual([]);
    expect(rep.upToDate.sort()).toEqual(['bike-naked', 'garage']);
  });

  it('a newer recipe makes the slot out of date and reinstalls it', async () => {
    const m = await manifest();
    await installWorld(inbox, { manifest: m, runner: fake });
    const versions = { ...RECIPE_VERSION, bike: '999' };
    const st = await worldStatus(inbox, { manifest: m, versions });
    expect(st.find((s) => s.slot === 'bike-naked')!.state).toBe('out-of-date');
    expect(st.find((s) => s.slot === 'garage')!.state).toBe('installed');
    calls = [];
    const rep = await installWorld(inbox, { manifest: m, runner: fake, versions });
    expect(calls).toEqual(['bike:bike.glb']);
    expect(rep.installed).toEqual(['bike-naked']);
    expect((await readAsset('bike-naked')).meta.canon!.recipeVersion).toBe('999');
  });

  it('an edited bike map makes the bike out of date and reinstalls it (with J refitted after)', async () => {
    const m = await manifest();
    const worldDir = path.join(ws.home, 'world-src');
    await mkdir(path.join(worldDir, 'maps'), { recursive: true });
    const src = path.join(import.meta.dirname, '../../world/maps/bike-naked.json');
    await copyFile(src, path.join(worldDir, 'maps/bike-naked.json'));
    await installWorld(inbox, { manifest: m, runner: fake, worldDir });
    expect((await worldStatus(inbox, { manifest: m, worldDir })).find((s) => s.slot === 'bike-naked')!.state).toBe('installed');
    const map = JSON.parse(await readFile(src, 'utf8'));
    await writeFile(path.join(worldDir, 'maps/bike-naked.json'), JSON.stringify({ ...map, maxLeanDeg: 48 }));
    const st = (await worldStatus(inbox, { manifest: m, worldDir })).find((s) => s.slot === 'bike-naked')!;
    expect(st.state).toBe('out-of-date');
    expect(st.message).toMatch(/its map changed/);
    calls = [];
    expect((await installWorld(inbox, { manifest: m, runner: fake, worldDir })).installed).toEqual(['bike-naked']);
    expect(calls).toEqual(['bike:bike.glb']);
  });

  it('the garage installs with its spots, and an edited garage map reinstalls it and rewrites spots.json', async () => {
    const m = WorldManifestSchema.parse({ ...(await manifest()), slots: (await manifest()).slots.map((x) => (x.id === 'garage' ? { ...x, map: 'maps/garage.json' } : x)) });
    const worldDir = path.join(ws.home, 'world-src');
    await mkdir(path.join(worldDir, 'maps'), { recursive: true });
    const src = JSON.parse(await readFile(path.join(import.meta.dirname, '../../world/maps/garage.json'), 'utf8'));
    await writeFile(path.join(worldDir, 'maps/garage.json'), JSON.stringify(src));
    await installWorld(inbox, { manifest: m, runner: fake, worldDir, only: ['garage'] });
    const dir = path.dirname((await readAsset('garage')).modelPath);
    expect(Object.keys(JSON.parse(await readFile(path.join(dir, 'spots.json'), 'utf8')))).toContain('bay-1');
    src.spots['bay-1'].headingDeg = 90;
    await writeFile(path.join(worldDir, 'maps/garage.json'), JSON.stringify(src));
    expect((await worldStatus(inbox, { manifest: m, worldDir })).find((s) => s.slot === 'garage')!.state).toBe('out-of-date');
    await installWorld(inbox, { manifest: m, runner: fake, worldDir, only: ['garage'] });
    const dir2 = path.dirname((await readAsset('garage')).modelPath);
    expect(JSON.parse(await readFile(path.join(dir2, 'spots.json'), 'utf8'))['bay-1'].headingDeg).toBe(90);
  });

  it('sets get textures sized for the graphics card, and a different card makes them out of date', async () => {
    const maps: unknown[] = [];
    const spy: typeof runRecipe = async (kind, input, map, outDir) => {
      if (kind === 'static') maps.push(map);
      return fake(kind, input, map, outDir);
    };
    const prev = process.env.SHORTSMITH_GPU_TIER;
    try {
      delete process.env.SHORTSMITH_GPU_TIER;
      await installWorld(inbox, { manifest: await manifest(), runner: spy, only: ['garage'] });
      expect(maps).toEqual([{ textureCap: 1024 }]);
      expect((await findCanon('garage'))!.canon!.textureCap).toBe(1024);
      process.env.SHORTSMITH_GPU_TIER = 'high';
      const st = (await worldStatus(inbox, { manifest: await manifest() })).find((s) => s.slot === 'garage')!;
      expect(st).toMatchObject({ state: 'out-of-date', message: expect.stringMatching(/prepared for a weaker graphics card than this one; run world_install again/) });
      await installWorld(inbox, { manifest: await manifest(), runner: spy, only: ['garage'] });
      expect(maps[1]).toEqual({ textureCap: 2048 });
    } finally {
      if (prev === undefined) delete process.env.SHORTSMITH_GPU_TIER;
      else process.env.SHORTSMITH_GPU_TIER = prev;
    }
  });

  it('a changed file is not installed and the report says why', async () => {
    const m = await manifest();
    await writeFile(path.join(inbox, 'bike.glb'), Buffer.concat([await readFile(path.join(inbox, 'bike.glb')), Buffer.alloc(4)]));
    const rep = await installWorld(inbox, { manifest: m, runner: fake });
    expect(rep.installed).toEqual(['garage']);
    expect(rep.problems.find((p) => p.slot === 'bike-naked')!.message).toMatch(/differs from the one the recipe was tested on/);
  });

  it('an installed slot whose download changed is not reinstalled from the changed file', async () => {
    const m = await manifest();
    await installWorld(inbox, { manifest: m, runner: fake });
    await writeFile(path.join(inbox, 'bike.glb'), Buffer.concat([await readFile(path.join(inbox, 'bike.glb')), Buffer.alloc(4)]));
    calls = [];
    const rep = await installWorld(inbox, { manifest: m, runner: fake, versions: { ...RECIPE_VERSION, bike: '999' } });
    expect(calls).toEqual([]);
    expect(rep.problems.find((p) => p.slot === 'bike-naked')!.message).toMatch(/differs from the one the recipe was tested on/);
  });

  it('a missing download is reported with its link', async () => {
    const rep = await installWorld(inbox, { manifest: await manifest(), runner: fake });
    expect(rep.problems.find((p) => p.slot === 'prop-paddock-stand')!.message).toContain('https://sketchfab.com/3d-models/x-1');
    expect((await worldStatus(inbox, { manifest: await manifest() })).find((s) => s.slot === 'prop-paddock-stand')!.state).toBe('missing');
  });

  it('only installs the slots asked for', async () => {
    const rep = await installWorld(inbox, { manifest: await manifest(), runner: fake, only: ['garage'] });
    expect(rep.installed).toEqual(['garage']);
    expect(calls).toEqual(['static:garage (1).glb']);
  });

  it('a recipe failure is reported for that slot and the others still install', async () => {
    const failing: typeof runRecipe = async (kind, input, map, out) => {
      if (kind === 'bike') throw new Error('The bike prep recipe stopped: boom');
      return fake(kind, input, map, out);
    };
    await mkdir(path.join(ws.home, 'x'), { recursive: true });
    const rep = await installWorld(inbox, { manifest: await manifest(), runner: failing });
    expect(rep.installed).toEqual(['garage']);
    expect(rep.problems.find((p) => p.slot === 'bike-naked')!.message).toMatch(/boom/);
  });

  describe('J', () => {
    const HELMET = 'https://sketchfab.com/3d-models/alpinestars-supertech-r10-127805164dc54cf0bccd8cbf234951e3';
    const BOOTS = 'https://sketchfab.com/3d-models/motorcycle-racing-boot-a674367275d448e285d8c51c31eced63';
    const BIKE2 = 'https://sketchfab.com/3d-models/stark-varg-sm-bab4fe6d066342eeb96611f37c616311';
    let riderInputs: Record<string, unknown>[];
    const runner: typeof runRecipe = async (kind, input, map, outDir) => {
      if (kind !== 'rider') return fake(kind, input, map, outDir);
      const inp = map as unknown as { bikes: Record<string, unknown> };
      riderInputs.push(inp as never);
      await writeFile(path.join(outDir, 'model.glb'), 'glb');
      const clips: Record<string, { durationSec: number; strideM?: number }> = { idle: { durationSec: 11 }, walk: { durationSec: 1.2, strideM: 1.19 } };
      for (const b of Object.keys(inp.bikes)) for (const p of ['neutral', 'tuck', 'footdown']) clips[`ride-${b}-${p}`] = { durationSec: 0.033 };
      return { glb: path.join(outDir, 'model.glb'), rig: null, triangles: 70000, rider: { triangles: 70000, heightM: 1.78, clips, bones: ['Bip01 Pelvis', 'Bip01 Head'] } };
    };
    const fetchRider = async () => ({
      // The crouch comes first: its name also says idle (m_crouch_idle), and must not be taken for the idle clip.
      'Assets/Animations/all_animations_max_motextr_static/m_crouch_idle.max.fbx': '/c/crouch.fbx',
      'Assets/Avatars/Adults/Male_Adult_07/Export/Male_Adult_07.fbx': '/c/body.fbx',
      'Assets/Avatars/Adults/Male_Adult_07/Textures/m013_body_color.tga': '/c/bc.tga',
      'Assets/Animations/all_animations_max_motextr_static/m_idle_neutral_01.max.fbx': '/c/idle.fbx',
      'Assets/Animations/all_animations_max_motextr_xy/m_walk_neutral_01.max.fbx': '/c/walk.fbx',
    });

    async function jManifest(withBike2 = false): Promise<WorldManifest> {
      const base = await manifest();
      const h = path.join(inbox, 'helmet.glb');
      const bt = path.join(inbox, 'boot.glb');
      const slots: unknown[] = [
        base.slots[0],
        { id: 'gear-helmet', kind: 'gear', recipe: 'gear', source: HELMET, title: 'Alpinestars Supertech R10', author: 'Gratisphile', license: 'CC-BY-4.0', sha256: existsSync(h) ? await sha(h) : '0'.repeat(64) },
        { id: 'gear-boots', kind: 'gear', recipe: 'gear', source: BOOTS, title: 'motorcycle racing boot', author: 'Kaustav Basu', license: 'CC-BY-4.0', sha256: await sha(bt) },
        { id: 'j', kind: 'rider', recipe: 'rider', license: 'MIT', title: 'Microsoft Rocketbox avatar Male_Adult_07', author: 'Microsoft', source: 'https://github.com/microsoft/Microsoft-Rocketbox', commit: 'abc123', heightM: 1.78, gear: { helmet: 'gear-helmet', boots: 'gear-boots' }, paint: { helmet: '#1f3a5f', glass: '#0b0d10' }, files: [{ path: 'Assets/a.fbx', sha256: '1'.repeat(64) }] },
      ];
      if (withBike2) slots.push({ id: 'bike-supermoto', kind: 'bike', recipe: 'bike', map: 'maps/bike-naked.json', source: BIKE2, title: 'Stark Varg SM', author: 'Hari Yojuta', license: 'CC-BY-4.0', sha256: await sha(path.join(inbox, 'varg.glb')) });
      return WorldManifestSchema.parse({ version: 1, slots });
    }

    beforeEach(async () => {
      riderInputs = [];
      await writeGlb(path.join(inbox, 'helmet.glb'), { extras: sketchfabExtras(HELMET), nodes: ['shell'] });
      await writeGlb(path.join(inbox, 'boot.glb'), { extras: sketchfabExtras(BOOTS), nodes: ['boot'] });
    });

    it('j installs with the clips for each installed bike', async () => {
      const m = await jManifest();
      const rep = await installWorld(inbox, { manifest: m, runner, fetchRider });
      expect(rep.installed).toEqual(['bike-naked', 'j']);
      expect(Object.keys(riderInputs[0]!.bikes as object)).toEqual(['bike-naked']);
      expect(riderInputs[0]).toMatchObject({ helmet: path.join(inbox, 'helmet.glb'), boots: path.join(inbox, 'boot.glb'), heightM: 1.78, anims: { idle: '/c/idle.fbx', walk: '/c/walk.fbx', crouch: '/c/crouch.fbx' }, textures: { bodyColor: '/c/bc.tga' } });
      const { meta } = await readAsset('j');
      expect(meta.character).toMatchObject({ rig: 'rocketbox' });
      expect(Object.keys(meta.character!.clips)).toContain('ride-bike-naked-neutral');
      expect(meta.character!.clips.walk!.strideM).toBe(1.19);
      expect(meta.animations).toContain('ride-bike-naked-tuck');
      expect(meta.canon).toMatchObject({ slot: 'j', recipe: 'rider', bikes: ['bike-naked'], sourceSha: 'abc123' });
      expect(meta.canon!.credit.license).toBe('MIT');
      expect(meta.canon!.gear!.map((g) => g.title)).toEqual(['Alpinestars Supertech R10', 'motorcycle racing boot']);
    });

    it('j is out of date after a new bike is installed, and is fitted to it next time', async () => {
      await installWorld(inbox, { manifest: await jManifest(), runner, fetchRider });
      await writeGlb(path.join(inbox, 'varg.glb'), { extras: sketchfabExtras(BIKE2), nodes: ['frame2'] });
      const m = await jManifest(true);
      await installWorld(inbox, { manifest: m, runner, fetchRider, only: ['bike-supermoto'] });
      const st = await worldStatus(inbox, { manifest: m });
      const j = st.find((s) => s.slot === 'j')!;
      expect(j.state).toBe('out-of-date');
      expect(j.message).toMatch(/Stark Varg SM/);
      const rep = await installWorld(inbox, { manifest: m, runner, fetchRider });
      expect(rep.installed).toEqual(['j']);
      expect(Object.keys(riderInputs.at(-1)!.bikes as object).sort()).toEqual(['bike-naked', 'bike-supermoto']);
    });

    it('j out of date with his helmet gone from the inbox names it and runs nothing', async () => {
      await installWorld(inbox, { manifest: await jManifest(), runner, fetchRider });
      await writeGlb(path.join(inbox, 'varg.glb'), { extras: sketchfabExtras(BIKE2), nodes: ['frame2'] });
      const m = await jManifest(true);
      await installWorld(inbox, { manifest: m, runner, fetchRider, only: ['bike-supermoto'] });
      await rm(path.join(inbox, 'helmet.glb'));
      const rep = await installWorld(inbox, { manifest: m, runner, fetchRider });
      expect(rep.installed).toEqual([]);
      expect(rep.problems.find((p) => p.slot === 'j')!.message).toMatch(/Alpinestars Supertech R10/);
      expect(riderInputs).toHaveLength(1);
    });

    it('j is out of date after his bike is reinstalled with a newer recipe', async () => {
      const m = await jManifest();
      await installWorld(inbox, { manifest: m, runner, fetchRider });
      const v2 = { ...RECIPE_VERSION, bike: RECIPE_VERSION.bike + '-next' };
      await installWorld(inbox, { manifest: m, runner, fetchRider, versions: v2, only: ['bike-naked'] });
      const j = (await worldStatus(inbox, { manifest: m, versions: v2 })).find((s) => s.slot === 'j')!;
      expect(j.state).toBe('out-of-date');
      expect(j.message).toMatch(/Three Cylinder Naked Street Bike/);
      const rep = await installWorld(inbox, { manifest: m, runner, fetchRider, versions: v2 });
      expect(rep.installed).toEqual(['j']);
      expect((await worldStatus(inbox, { manifest: m, versions: v2 })).find((s) => s.slot === 'j')!.state).toBe('installed');
    });

    it('j is out of date when his boots download changes', async () => {
      await installWorld(inbox, { manifest: await jManifest(), runner, fetchRider });
      await writeGlb(path.join(inbox, 'boot.glb'), { extras: sketchfabExtras(BOOTS), nodes: ['boot', 'lace'] });
      const m = await jManifest();
      const j = (await worldStatus(inbox, { manifest: m })).find((s) => s.slot === 'j')!;
      expect(j.state).toBe('out-of-date');
      expect(j.message).toMatch(/motorcycle racing boot/);
    });

    it('j without the helmet download names it and installs nothing', async () => {
      await rm(path.join(inbox, 'helmet.glb'));
      const m = await jManifest();
      const rep = await installWorld(inbox, { manifest: m, runner, fetchRider });
      expect(rep.installed).toEqual(['bike-naked']);
      expect(rep.problems.find((p) => p.slot === 'j')!.message).toMatch(/Alpinestars Supertech R10/);
      expect(await findCanon('j')).toBeNull();
      expect(riderInputs).toEqual([]);
    });

    it('gear slots are not installed on their own', async () => {
      const m = await jManifest();
      const rep = await installWorld(inbox, { manifest: m, runner, fetchRider });
      expect(rep.installed).not.toContain('gear-helmet');
      expect(await findCanon('gear-helmet')).toBeNull();
      const st = await worldStatus(inbox, { manifest: m });
      expect(st.find((s) => s.slot === 'gear-boots')!.message).toMatch(/installs with J/);
      const alone = await installWorld(inbox, { manifest: m, runner, fetchRider, only: ['gear-helmet'] });
      expect(alone.problems).toEqual([{ slot: 'gear-helmet', message: expect.stringMatching(/installs with J: install "j"/) }]);
    });
  });
});

