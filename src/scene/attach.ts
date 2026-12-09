import { glbInfo, LONG_CLIP_SEC } from '../library/glb-info.ts';
import { readAsset } from '../library/read.ts';
import { attachOrder, sanitizeNodeName } from '../runtime/attach-pose.ts';
import { assetIdOf, type Scene } from './schema.ts';
import { sceneTriangleBudget as sceneBudget } from '../gpu-tier.ts';

export { attachOrder };

interface Issue {
  path: string;
  message: string;
}

/** Node names (as three.js names them after loading) of an object's model, or null when it cannot be read. */
async function nodesOf(asset: string | undefined): Promise<string[] | null> {
  if (!asset) return null;
  try {
    const { meta, modelPath } = await readAsset(assetIdOf(asset));
    if (meta.kind === 'hdri') return null;
    return (await glbInfo(modelPath)).nodes.map(sanitizeNodeName);
  } catch {
    return null;
  }
}

function suggest(name: string, nodes: string[]): string {
  const key = name.toLowerCase().replace(/^mixamorig\d*/, '');
  const close = nodes.filter((n) => n.toLowerCase().includes(key) || key.includes(n.toLowerCase().replace(/^mixamorig\d*/, ''))).slice(0, 6);
  const list = close.length ? close : nodes.slice(0, 12);
  return list.length ? ` (${close.length ? 'did you mean' : 'it has'}: ${list.join(', ')}${!close.length && nodes.length > 12 ? ', …' : ''})` : '';
}

/** Errors in objects[].attach: unknown objects or nodes, overlapping or empty windows, cycles, physics bodies. */
export async function checkAttachments(scene: Scene): Promise<Issue[]> {
  const out: Issue[] = [];
  const ids = new Set(scene.objects.map((o) => o.id));
  const bodies = new Set((scene.physics?.bodies ?? []).map((b) => b.object));
  const cache = new Map<string, Promise<string[] | null>>();
  const nodes = (id: string) => {
    const o = scene.objects.find((x) => x.id === id);
    let p = cache.get(id);
    if (!p) cache.set(id, (p = nodesOf(o?.asset)));
    return p;
  };
  const { duration } = scene.format;
  for (const [i, o] of scene.objects.entries()) {
    if (!o.attach?.length) continue;
    if (bodies.has(o.id)) out.push({ path: `objects[${i}].attach`, message: `"${o.id}" has a physics body: an object is either simulated or held, not both` });
    const windows = o.attach.map((a) => [a.from, a.until ?? duration] as const);
    for (const [k, a] of o.attach.entries()) {
      const p = `objects[${i}].attach[${k}]`;
      if (a.to === o.id) out.push({ path: `${p}.to`, message: `"${o.id}" cannot hold itself` });
      else if (!ids.has(a.to)) out.push({ path: `${p}.to`, message: `unknown object "${a.to}" (known: ${[...ids].join(', ')})` });
      const [from, until] = windows[k];
      if (until <= from) out.push({ path: `${p}.until`, message: `must end after it starts (${from}s → ${until}s)` });
      if (from >= duration) out.push({ path: `${p}.from`, message: `starts at ${from}s, after the video ends (${duration}s)` });
      for (let j = 0; j < k; j++) {
        if (from < windows[j][1] && windows[j][0] < until) out.push({ path: `${p}.from`, message: `overlaps attach[${j}] (${windows[j][0]}s → ${windows[j][1]}s): one hold at a time` });
      }
      if (a.node && ids.has(a.to)) {
        const list = await nodes(a.to);
        if (list && !list.includes(sanitizeNodeName(a.node))) out.push({ path: `${p}.node`, message: `"${a.to}" has no node "${a.node}"${suggest(a.node, list)}` });
      }
      if (a.childNode) {
        const list = await nodes(o.id);
        if (list && !list.includes(sanitizeNodeName(a.childNode))) out.push({ path: `${p}.childNode`, message: `"${o.id}" has no node "${a.childNode}"${suggest(a.childNode, list)}` });
      }
    }
  }
  // Holds may chain (a cup in a hand of a person on a horse) but never loop back.
  const parents = new Map(scene.objects.map((o) => [o.id, new Set((o.attach ?? []).map((a) => a.to))]));
  const visiting = new Set<string>();
  const done = new Set<string>();
  const loop = (id: string): boolean => {
    if (done.has(id)) return false;
    if (visiting.has(id)) return true;
    visiting.add(id);
    for (const p of parents.get(id) ?? []) if (loop(p)) return true;
    visiting.delete(id);
    done.add(id);
    return false;
  };
  for (const [i, o] of scene.objects.entries()) {
    if (o.attach?.length && loop(o.id)) {
      out.push({ path: `objects[${i}].attach`, message: `"${o.id}" is part of a loop of holds (A holds B holds A)` });
      break;
    }
  }
  return out;
}

/** Non-blocking advice: clips that are whole performances. */
export async function clipWarnings(scene: Scene): Promise<Issue[]> {
  const out: Issue[] = [];
  const seen = new Set<string>();
  for (const [i, o] of scene.objects.entries()) {
    if (!o.animation || !o.asset) continue;
    let clips: Record<string, number>;
    try {
      clips = (await glbInfo((await readAsset(assetIdOf(o.asset))).modelPath)).clips;
    } catch {
      continue;
    }
    const used = [o.animation.clip, ...(o.animation.then ?? []).map((x) => x.clip)];
    for (const clip of new Set(used)) {
      const sec = clips[clip];
      const key = `${o.asset}:${clip}`;
      if (sec === undefined || seen.has(key)) continue;
      seen.add(key);
      if (Math.abs(sec - scene.format.duration) < 1) {
        out.push({
          path: `objects[${i}].animation`,
          message: `clip "${clip}" (${sec} s) is as long as the whole video: a performance timed to this narration. Use short clips chained with animation.then`,
        });
      } else if (sec > LONG_CLIP_SEC) {
        out.push({ path: `objects[${i}].animation`, message: `clip "${clip}" lasts ${sec} s: prefer short reusable clips (under ${LONG_CLIP_SEC} s) chained with animation.then` });
      }
    }
  }
  return out;
}

/** Above this many triangles in one scene, previews and renders slow down a lot (500k on onboard graphics, 2M with a dedicated card). */
export const sceneTriangleBudget = sceneBudget;

/** A warning when the models in the scene add up to more than the scene budget, naming the heaviest ones. */
export async function triangleWarnings(scene: Scene): Promise<Issue[]> {
  const counts: { i: number; id: string; tris: number }[] = [];
  for (const [i, o] of scene.objects.entries()) {
    if (!o.asset) continue;
    try {
      const { meta } = await readAsset(assetIdOf(o.asset));
      if (meta.stats?.triangles) counts.push({ i, id: o.id, tris: meta.stats.triangles });
    } catch {
      continue;
    }
  }
  const total = counts.reduce((n, c) => n + c.tris, 0);
  const budget = sceneTriangleBudget();
  if (total <= budget) return [];
  const heaviest = counts
    .sort((a, b) => b.tris - a.tris)
    .slice(0, 3)
    .map((c) => `${c.id} (${c.tris.toLocaleString('en-US')})`)
    .join(', ');
  return [
    {
      path: 'objects',
      message:
        `the scene's models add up to ${total.toLocaleString('en-US')} triangles (budget about ${budget.toLocaleString('en-US')} on this computer): ` +
        `previews and renders will be slow. Heaviest: ${heaviest}. Use lighter models, or fewer copies of the heavy ones.`,
    },
  ];
}
