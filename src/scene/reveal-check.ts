import type { Scene } from './schema.ts';
import { kitShells, objectNodeNames, unknownPartHint } from './kit-nodes.ts';

interface Issue {
  path: string;
  message: string;
}

/** Errors in objects[].reveal: reveals on effects, after the end, on parts the object does not have. */
export async function checkReveals(scene: Scene): Promise<Issue[]> {
  const out: Issue[] = [];
  const { duration } = scene.format;
  for (const [i, o] of scene.objects.entries()) {
    if (!o.reveal?.length) continue;
    const base = `objects[${i}].reveal`;
    if (o.custom) {
      out.push({ path: base, message: `"${o.id}" is a built-in effect: reveals work on models and kit machines` });
      continue;
    }
    const names = await objectNodeNames(o);
    for (const [k, r] of o.reveal.entries()) {
      const p = `${base}[${k}]`;
      if (r.start >= duration) out.push({ path: `${p}.start`, message: `starts at ${r.start}s, after the video ends (${duration}s)` });
      if (!r.parts && (r.type === 'cutaway' || r.type === 'ghost') && !kitShells(o)) {
        out.push({ path: `${p}.parts`, message: `name the parts to ${r.type === 'cutaway' ? 'cut' : 'ghost'}: only kit machines know their outer shells` });
      }
      if (!names) continue;
      r.parts?.forEach((part, j) => {
        if (!names.includes(part)) out.push({ path: `${p}.parts[${j}]`, message: `"${o.id}" has no part "${part}"${unknownPartHint(part, names)}` });
      });
    }
  }
  return out;
}
