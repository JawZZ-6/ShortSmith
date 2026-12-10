import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { assertSafeId, projectDir, workspaceRoot } from '../config.ts';
import { loadProject } from '../project/state.ts';
import { StyleSchema, type Style, type StyleInput } from './schema.ts';

/** Built-in styles shipped with shortsmith (repo styles/), copied into SHORTSMITH_HOME/styles when missing. */
const BUILTIN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'styles');

export function stylesDir(): string {
  return path.join(workspaceRoot(), 'styles');
}

async function exists(p: string): Promise<boolean> {
  return readFile(p).then(
    () => true,
    () => false,
  );
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, file);
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Adds what an older copy of a built-in lacks, never changing what it has: missing top-level sections, missing fields
 * inside a section (scenery.world, say), and built-in rules it does not list.
 */
export function mergeMissing(mine: Record<string, unknown>, builtin: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...mine };
  for (const [k, v] of Object.entries(builtin)) {
    const have = out[k];
    if (!(k in out)) out[k] = v;
    else if (isObj(have) && isObj(v)) out[k] = { ...have, ...Object.fromEntries(Object.entries(v).filter(([sk]) => !(sk in have))) };
    else if (k === 'rules' && Array.isArray(have) && Array.isArray(v)) out[k] = [...have, ...v.filter((r) => !have.includes(r))];
  }
  return out;
}

/**
 * Copies each built-in style into the styles folder. A copy nobody edited since shortsmith wrote it (its hash is in
 * .builtin.json) is replaced by the new built-in; an edited copy keeps every edit and only gains what it lacks
 * (mergeMissing). User edits always win.
 */
export async function ensureBuiltinStyles(): Promise<void> {
  await mkdir(stylesDir(), { recursive: true });
  const recordFile = path.join(stylesDir(), '.builtin.json');
  let record: Record<string, string> = {};
  try {
    record = JSON.parse(await readFile(recordFile, 'utf8')) as Record<string, string>;
  } catch {
    // first run, or an older install
  }
  let changed = false;
  for (const f of await readdir(BUILTIN_DIR)) {
    if (!f.endsWith('.json')) continue;
    const target = path.join(stylesDir(), f);
    const builtinText = await readFile(path.join(BUILTIN_DIR, f), 'utf8');
    try {
      const mineText = (await exists(target)) ? await readFile(target, 'utf8') : null;
      if (mineText === null || (record[f] && record[f] === sha(mineText) && mineText !== builtinText)) {
        await writeAtomic(target, builtinText);
        record[f] = sha(builtinText);
        changed = true;
        continue;
      }
      if (mineText === builtinText) {
        if (record[f] !== sha(builtinText)) {
          record[f] = sha(builtinText);
          changed = true;
        }
        continue;
      }
      const mine = JSON.parse(mineText) as Record<string, unknown>;
      const merged = mergeMissing(mine, JSON.parse(builtinText) as Record<string, unknown>);
      if (JSON.stringify(merged) !== JSON.stringify(mine)) await writeAtomic(target, JSON.stringify(merged, null, 2) + '\n');
    } catch {
      // a broken user file is left alone; readStyle reports why
    }
  }
  if (changed) await writeAtomic(recordFile, JSON.stringify(record, null, 2) + '\n');
}

export async function listStyles(): Promise<{ name: string; description: string; fidelity: string; palette: Record<string, string> }[]> {
  await ensureBuiltinStyles();
  const out = [];
  for (const f of (await readdir(stylesDir())).sort()) {
    if (!f.endsWith('.json')) continue;
    try {
      const s = StyleSchema.parse(JSON.parse(await readFile(path.join(stylesDir(), f), 'utf8')));
      out.push({ name: f.slice(0, -5), description: s.description, fidelity: s.art.fidelity, palette: s.palette });
    } catch {
      // a broken user file is skipped in the list; readStyle reports why
    }
  }
  return out;
}

export async function readStyle(name: string): Promise<Style> {
  assertSafeId(name, 'style name');
  await ensureBuiltinStyles();
  let text: string;
  try {
    text = await readFile(path.join(stylesDir(), `${name}.json`), 'utf8');
  } catch {
    const known = (await listStyles()).map((s) => s.name).join(', ');
    throw new Error(`Unknown style "${name}" (known: ${known}). Create it with style_save.`);
  }
  const parsed = StyleSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new Error(`Style "${name}" is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return { ...parsed.data, name };
}

export async function saveStyle(name: string, style: StyleInput): Promise<Style> {
  assertSafeId(name, 'style name');
  const parsed = StyleSchema.safeParse(style);
  if (!parsed.success) {
    throw new Error(`Invalid style: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`);
  }
  await ensureBuiltinStyles();
  await writeAtomic(path.join(stylesDir(), `${name}.json`), JSON.stringify({ ...parsed.data, name }, null, 2) + '\n');
  return { ...parsed.data, name };
}

/** Snapshots a style into the project's style.json (a scene input: changing it makes an approved scene stale). */
export async function setProjectStyle(projectId: string, name: string): Promise<Style> {
  await loadProject(projectId);
  const style = await readStyle(name);
  await writeAtomic(path.join(projectDir(projectId), 'style.json'), JSON.stringify(style, null, 2) + '\n');
  return style;
}

/** The project's style snapshot, or null when it has none (the scene then uses its own values and the defaults). */
export async function projectStyle(projectId: string): Promise<Style | null> {
  let text: string;
  try {
    text = await readFile(path.join(projectDir(projectId), 'style.json'), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  return StyleSchema.parse(JSON.parse(text));
}
