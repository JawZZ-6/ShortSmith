import type { Anchor, Scene } from './schema.ts';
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

/** Errors in overlay anchors that name a part (node) the object does not have. */
export async function checkAnchorNodes(scene: Scene): Promise<Issue[]> {
  const out: Issue[] = [];
  const cache = new Map<string, Promise<string[] | null>>();
  for (const [i, ov] of (scene.overlays ?? []).entries()) {
    const anchors: [string, Anchor][] = ov.type === 'arrow' ? [[`overlays[${i}].from`, ov.from], [`overlays[${i}].to`, ov.to]] : [[`overlays[${i}].anchor`, ov.anchor]];
    for (const [p, a] of anchors) {
      if (!('object' in a) || !a.node) continue;
      const o = scene.objects.find((x) => x.id === a.object);
      if (!o) continue;
      if (o.custom) {
        out.push({ path: `${p}.node`, message: `"${o.id}" is a built-in effect and has no parts` });
        continue;
      }
      let names = cache.get(o.id);
      if (!names) cache.set(o.id, (names = objectNodeNames(o)));
      const list = await names;
      if (list && !list.includes(a.node)) out.push({ path: `${p}.node`, message: `"${o.id}" has no part "${a.node}"${unknownPartHint(a.node, list)}` });
    }
  }
  return out;
}
