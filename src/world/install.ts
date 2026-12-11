import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assetDir, type AssetMeta } from '../library/read.ts';
import { installAsset, listAssets } from '../library/write.ts';
import { workspaceRoot } from '../config.ts';
import { scanInbox, type SlotStatus } from './inbox.ts';
import { loadManifest, loadMap, type WorldManifest, type WorldSlot } from './manifest.ts';
import { RECIPE_VERSION, runRecipe, type RecipeKind } from './recipe.ts';

export function defaultInbox(): string {
  return path.join(workspaceRoot(), 'world-inbox');
}

interface Opts {
  manifest?: WorldManifest;
  versions?: Record<RecipeKind, string>;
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

function current(meta: AssetMeta | null, slot: WorldSlot, versions: Record<RecipeKind, string>): boolean {
  return standalone(slot) && !!meta?.canon && meta.canon.sourceSha === slot.sha256 && meta.canon.recipeVersion === versions[slot.recipe];
}

/** Every slot: installed and current, out of date (newer recipe or another download), or what the inbox says. */
export async function worldStatus(inbox = defaultInbox(), opts: Opts = {}): Promise<WorldSlotReport[]> {
  const manifest = opts.manifest ?? loadManifest();
  const versions = opts.versions ?? RECIPE_VERSION;
  const scan = await scanInbox(inbox, manifest);
  const out: WorldSlotReport[] = [];
  for (const slot of manifest.slots) {
    const meta = await findCanon(slot.id);
    const s = scan.find((x) => x.slot === slot.id);
    if (!s) continue; // the rider (J): reported by its own installer
    if (current(meta, slot, versions)) out.push({ slot: slot.id, state: 'installed', assetId: meta!.id, message: `${slot.title}: installed` });
    else if (meta && s.state === 'ready')
      out.push({ slot: slot.id, state: 'out-of-date', assetId: meta.id, file: s.file, message: `${slot.title}: installed with an older recipe; run world_install again` });
    else if (meta) out.push({ slot: slot.id, state: 'out-of-date', assetId: meta.id, message: `${slot.title}: installed with an older recipe, but ${s.message}` });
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
export async function installWorld(inbox = defaultInbox(), opts: Opts & { only?: string[]; runner?: typeof runRecipe } = {}): Promise<InstallReport> {
  const manifest = opts.manifest ?? loadManifest();
  const versions = opts.versions ?? RECIPE_VERSION;
  const runner = opts.runner ?? runRecipe;
  const status = await worldStatus(inbox, { manifest, versions });
  const rep: InstallReport = { installed: [], upToDate: [], problems: [] };
  for (const slot of manifest.slots) {
    if (opts.only && !opts.only.includes(slot.id)) continue;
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
      const map = slot.recipe === 'bike' ? loadMap(slot) : null;
      const res = await runner(slot.recipe, st.file!, map, work);
      const files: Record<string, Buffer> = { 'model.glb': await readFile(res.glb) };
      if (res.rig) files['rig.json'] = Buffer.from(JSON.stringify(res.rig, null, 2));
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
  return rep;
}
