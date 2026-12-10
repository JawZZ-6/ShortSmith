import { copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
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

/**
 * Copies each built-in style into the styles folder unless a file of that name is already there (user edits win). A copy
 * from an older version gets the sections it lacks (new top-level fields such as art, scenery and rules) from the
 * built-in; fields it has are never touched.
 */
export async function ensureBuiltinStyles(): Promise<void> {
  await mkdir(stylesDir(), { recursive: true });
  for (const f of await readdir(BUILTIN_DIR)) {
    if (!f.endsWith('.json')) continue;
    const target = path.join(stylesDir(), f);
    if (!(await exists(target))) {
      await copyFile(path.join(BUILTIN_DIR, f), target);
      continue;
    }
    try {
      const mine = JSON.parse(await readFile(target, 'utf8')) as Record<string, unknown>;
      const builtin = JSON.parse(await readFile(path.join(BUILTIN_DIR, f), 'utf8')) as Record<string, unknown>;
      const missing = Object.keys(builtin).filter((k) => !(k in mine));
      if (missing.length) await writeAtomic(target, JSON.stringify({ ...mine, ...Object.fromEntries(missing.map((k) => [k, builtin[k]])) }, null, 2) + '\n');
    } catch {
      // a broken user file is left alone; readStyle reports why
    }
  }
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
