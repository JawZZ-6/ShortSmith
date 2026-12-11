import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { readAsset } from '../library/read.ts';
import { assetIdOf, type Scene } from '../scene/schema.ts';

const LICENSE_NAMES: Record<string, string> = { 'CC-BY-4.0': 'CC BY 4.0', 'CC0-1.0': 'CC0 1.0', MIT: 'the MIT licence' };

/** Credits for the J's-world (canon) models and any other CC BY models a scene uses, ready to paste into the video description; "" if none. */
export async function creditsText(scene: Scene): Promise<string> {
  const ids = [...new Set(scene.objects.map((o) => o.asset).filter((a): a is string => !!a).map(assetIdOf))];
  const blocks: string[] = [];
  for (const id of ids) {
    const { meta } = await readAsset(id).catch(() => ({ meta: null }));
    const c = meta?.canon?.credit;
    if (c) {
      for (const x of [c, ...(meta!.canon!.gear ?? [])]) blocks.push(`"${x.title}" by ${x.author}\n${x.source}\nLicensed under ${LICENSE_NAMES[x.license] ?? x.license}`);
      continue;
    }
    // Any other CC BY model (e.g. Poly Pizza stores 'CC-BY-4.0: "Title" by Author (url)').
    const m = meta?.license.match(/^(CC-BY[^\s:]*)\s*:?\s*(.*)$/i);
    if (!meta || !m) continue;
    const lic = m[1]!;
    const rest = m[2]!.trim();
    const link = rest.match(/\((https?:[^)]+)\)\s*$/)?.[1] ?? meta.sourceUrl;
    const who = (link ? rest.replace(/\s*\((https?:[^)]+)\)\s*$/, '') : rest) || `"${meta.name}"`;
    blocks.push(`${who}${link ? `\n${link}` : ''}\nLicensed under ${LICENSE_NAMES[lic] ?? lic.replace(/-/g, ' ').replace(/^CC BY/i, 'CC BY')}`);
  }
  return blocks.length ? `3D models:\n\n${blocks.join('\n\n')}\n` : '';
}

/** Writes out/credits.txt for the project when it uses canon models; returns the path, or null when there is none. */
export async function writeCredits(projectId: string, scene: Scene): Promise<string | null> {
  const text = await creditsText(scene);
  if (!text) return null;
  const file = path.join(projectDir(projectId), 'out', 'credits.txt');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
  return file;
}
