import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assetDir, type AssetMeta } from '../library/read.ts';
import { installAsset, listAssets } from '../library/write.ts';
import { workspaceRoot } from '../config.ts';
import { scanInbox, type SlotStatus } from './inbox.ts';
import { loadManifest, loadMap, loadSetMap, WORLD_DIR, type WorldManifest, type WorldSlot } from './manifest.ts';
import { createHash } from 'node:crypto';
import { RECIPE_VERSION, runRecipe, type RecipeKind } from './recipe.ts';
import { worldTextureCap } from '../gpu-tier.ts';
import { fetchRocketbox } from './rocketbox.ts';
import { RIDER_OFFSETS, type RiderInput } from './rider.ts';
import { BikeRigSchema, type BikeRig } from './rig.ts';

export function defaultInbox(): string {
  return path.join(workspaceRoot(), 'world-inbox');
}

interface Opts {
  manifest?: WorldManifest;
  /** Where the slot maps live (default the plugin's world folder). */
  worldDir?: string;
  versions?: Record<RecipeKind, string>;
}

type FetchRider = (slot: WorldSlot, cacheDir: string) => Promise<Record<string, string>>;

/** The installed canon bikes (slot ids, sorted). */
async function installedBikes(): Promise<string[]> {
  return (await listAssets()).filter((m) => m.canon?.recipe === 'bike').map((m) => m.canon!.slot).sort();
}

/** What J would be fitted to now: each installed bike's download and recipe, and each gear download, by slot id. */
async function riderFit(slot: WorldSlot, manifest: WorldManifest): Promise<Record<string, string>> {
  const fit: Record<string, string> = {};
  for (const m of await listAssets()) if (m.canon?.recipe === 'bike') fit[m.canon.slot] = `${m.canon.sourceSha}:${m.canon.recipeVersion}:${m.canon.mapSha ?? ''}`;
  for (const id of [slot.gear!.helmet, slot.gear!.boots]) fit[id] = manifest.slots.find((x) => x.id === id)?.sha256 ?? '';
  return fit;
}

type RiderReport = WorldSlotReport & { needsGear?: boolean };

/** The rider's state: installed and fitted to every installed bike and his gear, out of date, or waiting for his gear. */
async function riderStatus(slot: WorldSlot, manifest: WorldManifest, scan: SlotStatus[], versions: Record<RecipeKind, string>): Promise<RiderReport> {
  const meta = await findCanon(slot.id);
  const bikes = await installedBikes();
  const gearMissing = [slot.gear!.helmet, slot.gear!.boots]
    .map((id) => ({ g: manifest.slots.find((x) => x.id === id), s: scan.find((x) => x.slot === id) }))
    .filter(({ s }) => s?.state !== 'ready');
  const name = `J (${slot.title})`;
  const title = (id: string) => manifest.slots.find((x) => x.id === id)?.title ?? id;
  let why = '';
  if (meta?.canon) {
    if (meta.canon.recipeVersion !== versions.rider || meta.canon.sourceSha !== slot.commit) why = 'installed with an older recipe';
    else {
      const have = meta.canon.fit ?? {};
      const now = await riderFit(slot, manifest);
      const added = bikes.filter((b) => !(b in have));
      const removed = Object.keys(have).filter((k) => !(k in now));
      const changed = Object.keys(now).filter((k) => k in have && have[k] !== now[k]);
      if (!meta.canon.fit) why = 'fitted by an older install';
      else if (added.length) why = `installed before ${added.map(title).join(', ')} was added`;
      else if (removed.length) why = `fitted to ${removed.map(title).join(', ')}, which is no longer installed`;
      else if (changed.length) why = `fitted to an older copy of ${changed.map(title).join(', ')}`;
      else return { slot: slot.id, state: 'installed', assetId: meta.id, message: `${name}: installed, fitted to ${bikes.map(title).join(', ') || 'no bike yet'}` };
    }
  }
  if (gearMissing.length) {
    const what = gearMissing.map(({ g, s }) => (s ? s.message : `"${g?.title ?? '?'}"`)).join('; ');
    return { slot: slot.id, state: meta ? 'out-of-date' : 'missing', assetId: meta?.id, needsGear: true, message: `${name}${why ? ` ${why};` : ''} needs his gear in the inbox first: ${what}` };
  }
  return { slot: slot.id, state: meta ? 'out-of-date' : 'ready', assetId: meta?.id, message: meta ? `${name}: ${why}; run world_install again to fit him` : `${name}: ready to install` };
}

export type WorldState = 'installed' | 'out-of-date' | SlotStatus['state'];
export interface WorldSlotReport {
  slot: string;
  state: WorldState;
  assetId?: string;
  file?: string;
  message: string;
}

/** The installed canon asset of a slot, if any. */
export async function findCanon(slot: string): Promise<AssetMeta | null> {
  return (await listAssets()).find((m) => m.canon?.slot === slot) ?? null;
}

/** Slots prepared and installed on their own (gear installs with J, J with his own recipe). */
function standalone(slot: WorldSlot): slot is WorldSlot & { recipe: 'bike' | 'static'; sha256: string } {
  return (slot.recipe === 'bike' || slot.recipe === 'static') && !!slot.sha256;
}

/** A fingerprint of the slot's map (bike or set) as it reads now (whitespace doesn't count), or undefined. */
function mapSha(slot: WorldSlot, dir = WORLD_DIR): string | undefined {
  if (!standalone(slot) || !slot.map) return undefined;
  try {
    return createHash('sha256').update(JSON.stringify(slot.recipe === 'bike' ? loadMap(slot, dir) : loadSetMap(slot, dir))).digest('hex');
  } catch {
    return undefined;
  }
}

/** Why an installed slot is out of date ('' when it is current). */
function staleness(meta: AssetMeta | null, slot: WorldSlot, versions: Record<RecipeKind, string>, dir?: string): string {
  if (!standalone(slot) || !meta?.canon) return 'not installed';
  if (meta.canon.sourceSha !== slot.sha256) return 'installed from another download';
  if (meta.canon.recipeVersion !== versions[slot.recipe]) return 'installed with an older recipe';
  if (slot.map && meta.canon.mapSha !== mapSha(slot, dir)) return 'its map changed since it was installed';
  if (slot.recipe === 'static' && (meta.canon.textureCap ?? 2048) !== worldTextureCap())
    return `its textures were prepared for ${(meta.canon.textureCap ?? 2048) > worldTextureCap() ? 'a stronger' : 'a weaker'} graphics card than this one`;
  return '';
}

/** Every slot: installed and current, out of date (newer recipe or another download), or what the inbox says. */
export async function worldStatus(inbox = defaultInbox(), opts: Opts = {}): Promise<WorldSlotReport[]> {
  const manifest = opts.manifest ?? loadManifest();
  const versions = opts.versions ?? RECIPE_VERSION;
  const scan = await scanInbox(inbox, manifest);
  const out: WorldSlotReport[] = [];
  for (const slot of manifest.slots) {
    const meta = await findCanon(slot.id);
    if (slot.recipe === 'rider') {
      out.push(await riderStatus(slot, manifest, scan, versions));
      continue;
    }
    const s = scan.find((x) => x.slot === slot.id)!;
    if (slot.recipe === 'gear') {
      out.push({ slot: slot.id, state: s.state, file: s.file, message: s.state === 'ready' ? `${slot.title}: ready (installs with J)` : s.message });
      continue;
    }
    const why = staleness(meta, slot, versions, opts.worldDir);
    if (!why) out.push({ slot: slot.id, state: 'installed', assetId: meta!.id, message: `${slot.title}: installed` });
    else if (meta && s.state === 'ready')
      out.push({ slot: slot.id, state: 'out-of-date', assetId: meta.id, file: s.file, message: `${slot.title}: ${why}; run world_install again` });
    else if (meta) out.push({ slot: slot.id, state: 'out-of-date', assetId: meta.id, message: `${slot.title}: ${why}, but ${s.message}` });
    else out.push({ slot: slot.id, state: s.state, file: s.file, message: s.message });
  }
  for (const s of scan.filter((x) => !x.slot)) out.push({ slot: '', state: s.state, file: s.file, message: s.message });
  return out;
}

export interface InstallReport {
  installed: string[];
  upToDate: string[];
  problems: { slot: string; message: string }[];
}

/**
 * Prepares each ready download with its slot's recipe and installs it as the canon asset `<slot id>` (replacing an
 * older copy). Slots already current are left alone; anything else is reported, never installed half-way.
 */
export async function installWorld(
  inbox = defaultInbox(),
  opts: Opts & { only?: string[]; runner?: typeof runRecipe; fetchRider?: FetchRider } = {},
): Promise<InstallReport> {
  const manifest = opts.manifest ?? loadManifest();
  const versions = opts.versions ?? RECIPE_VERSION;
  const runner = opts.runner ?? runRecipe;
  const status = await worldStatus(inbox, { manifest, versions, worldDir: opts.worldDir });
  const rep: InstallReport = { installed: [], upToDate: [], problems: [] };
  for (const slot of manifest.slots) {
    if (opts.only && !opts.only.includes(slot.id)) continue;
    if (slot.recipe === 'gear' && opts.only) {
      rep.problems.push({ slot: slot.id, message: `${slot.title} installs with J: install "j" instead` });
      continue;
    }
    if (!standalone(slot)) continue;
    const st = status.find((s) => s.slot === slot.id)!;
    if (st.state === 'installed') {
      rep.upToDate.push(slot.id);
      continue;
    }
    if (st.state !== 'ready' && !(st.state === 'out-of-date' && st.file)) {
      rep.problems.push({ slot: slot.id, message: st.message });
      continue;
    }
    const work = await mkdtemp(path.join(tmpdir(), 'shortsmith-world-'));
    try {
      const map = slot.recipe === 'bike' ? loadMap(slot, opts.worldDir) : slot.map ? loadSetMap(slot, opts.worldDir) : null;
      // Sets, props and places get textures sized for this computer's graphics card.
      const res = await runner(slot.recipe, st.file!, slot.recipe === 'static' ? { ...(map ?? {}), textureCap: worldTextureCap() } as never : map, work);
      const files: Record<string, Buffer> = { 'model.glb': await readFile(res.glb) };
      if (res.rig) files['rig.json'] = Buffer.from(JSON.stringify(res.rig, null, 2));
      if (res.spots) files['spots.json'] = Buffer.from(JSON.stringify(res.spots, null, 2));
      const meta: AssetMeta = {
        id: slot.id,
        name: slot.title,
        tags: ['canon', 'j-world', slot.kind, slot.id],
        kind: slot.kind === 'set' || slot.kind === 'place' ? 'environment' : 'object',
        source: 'user',
        license: slot.license,
        up: 'Y',
        forward: '-Z',
        pivot: 'base',
        animations: [],
        createdAt: new Date().toISOString(),
        look: 'photoreal',
        sourceUrl: slot.source,
        canon: {
          slot: slot.id,
          sourceSha: slot.sha256,
          recipe: slot.recipe,
          recipeVersion: versions[slot.recipe],
          ...(slot.map ? { mapSha: mapSha(slot, opts.worldDir) } : {}),
          ...(slot.recipe === 'static' ? { textureCap: worldTextureCap() } : {}),
          credit: { title: slot.title, author: slot.author, source: slot.source, license: slot.license },
        },
      };
      const old = await findCanon(slot.id);
      if (old) await rm(assetDir(old.id), { recursive: true, force: true });
      await installAsset(slot.id, meta, files);
      rep.installed.push(slot.id);
    } catch (err) {
      rep.problems.push({ slot: slot.id, message: (err as Error).message });
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  // J last: his riding clips are fitted to the bikes installed above.
  for (const slot of manifest.slots.filter((x) => x.recipe === 'rider')) {
    if (opts.only && !opts.only.includes(slot.id)) continue;
    const scan = await scanInbox(inbox, manifest);
    const st = await riderStatus(slot, manifest, scan, versions);
    if (st.state === 'installed') {
      rep.upToDate.push(slot.id);
      continue;
    }
    if (st.state === 'missing' || st.needsGear) {
      rep.problems.push({ slot: slot.id, message: st.message });
      continue;
    }
    try {
      await installRider(slot, manifest, scan, versions, runner, opts.fetchRider ?? ((s, d) => fetchRocketbox(s, d)));
      rep.installed.push(slot.id);
    } catch (err) {
      rep.problems.push({ slot: slot.id, message: (err as Error).message });
    }
  }
  return rep;
}

/** Picks a pinned Rocketbox file by what it is (its path). */
function pick(files: Record<string, string>, re: RegExp): string | undefined {
  const k = Object.keys(files).find((p) => re.test(p));
  return k ? files[k] : undefined;
}

async function installRider(
  slot: WorldSlot,
  manifest: WorldManifest,
  scan: SlotStatus[],
  versions: Record<RecipeKind, string>,
  runner: typeof runRecipe,
  fetchRider: FetchRider,
): Promise<void> {
  const files = await fetchRider(slot, path.join(workspaceRoot(), 'world-cache', 'rocketbox'));
  const body = pick(files, /\/Export\/[^/]+\.fbx$/);
  const idle = pick(files, /(?<!crouch_)idle[^/]*\.fbx$/i);
  const walk = pick(files, /walk[^/]*\.fbx$/i);
  const crouch = pick(files, /crouch[^/]*\.fbx$/i);
  if (!body || !idle || !walk) throw new Error(`The ${slot.id} slot does not pin a body, an idle and a walk file.`);
  const bikes: Record<string, BikeRig> = {};
  for (const id of await installedBikes()) bikes[id] = BikeRigSchema.parse(JSON.parse(await readFile(path.join(assetDir(id), 'rig.json'), 'utf8')));
  const gearFile = (id: string) => {
    const s = scan.find((x) => x.slot === id);
    if (s?.state !== 'ready' || !s.file) throw new Error(`J needs "${manifest.slots.find((x) => x.id === id)?.title ?? id}" in the inbox first`);
    return s.file;
  };
  const input: RiderInput = {
    textures: {
      bodyColor: pick(files, /_body_color\./),
      bodyNormal: pick(files, /_body_normal\./),
      headColor: pick(files, /_head_color\./),
      headNormal: pick(files, /_head_normal\./),
    },
    anims: { idle, walk, ...(crouch ? { crouch } : {}) },
    helmet: gearFile(slot.gear!.helmet),
    boots: gearFile(slot.gear!.boots),
    bikes,
    models: Object.fromEntries(Object.keys(bikes).map((id) => [id, path.join(assetDir(id), 'model.glb')])),
    heightM: slot.heightM!,
    paint: slot.paint!,
    offsets: RIDER_OFFSETS,
  };
  const work = await mkdtemp(path.join(tmpdir(), 'shortsmith-world-'));
  try {
    const res = await runner('rider', body, input, work);
    const r = res.rider!;
    const gearCredits = [slot.gear!.helmet, slot.gear!.boots].map((id) => manifest.slots.find((x) => x.id === id)!);
    const meta: AssetMeta = {
      id: slot.id,
      name: 'J',
      tags: ['canon', 'j-world', 'rider', 'character', slot.id],
      kind: 'object',
      source: 'user',
      license: slot.license,
      up: 'Y',
      forward: '-Z',
      pivot: 'base',
      animations: Object.keys(r.clips),
      createdAt: new Date().toISOString(),
      look: 'photoreal',
      sourceUrl: slot.source,
      realSize: { height_m: slot.heightM! },
      character: { rig: 'rocketbox', bones: r.bones, clips: r.clips },
      canon: {
        slot: slot.id,
        sourceSha: slot.commit!,
        recipe: 'rider',
        recipeVersion: versions.rider,
        bikes: Object.keys(bikes).sort(),
        fit: await riderFit(slot, manifest),
        credit: { title: slot.title, author: slot.author, source: slot.source, license: slot.license },
        gear: gearCredits.map((g) => ({ title: g.title, author: g.author, source: g.source, license: g.license })),
      },
    };
    const old = await findCanon(slot.id);
    if (old) await rm(assetDir(old.id), { recursive: true, force: true });
    await installAsset(slot.id, meta, { 'model.glb': await readFile(res.glb) });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
