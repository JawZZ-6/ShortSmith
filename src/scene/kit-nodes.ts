import { glbInfo } from '../library/glb-info.ts';
import { readAsset } from '../library/read.ts';
import { kitMechanism } from '../kit/registry.ts';
import { sanitizeNodeName } from '../runtime/attach-pose.ts';
import { assetIdOf, type SceneObject } from './schema.ts';

/**
 * The part (node) names an object can be addressed by in reveals, anchors and holds: a kit machine's part names, or a
 * model's node names as three.js names them after loading. Null when they cannot be read (custom effects, missing
 * assets, kit parameters that do not validate).
 */
export async function objectNodeNames(o: Pick<SceneObject, 'asset' | 'kit'>): Promise<string[] | null> {
  if (o.kit) {
    try {
      return Object.keys(kitMechanism(o.kit.type, o.kit.params ?? {}).rest);
    } catch {
      return null;
    }
  }
  if (!o.asset) return null;
  try {
    const { meta, modelPath } = await readAsset(assetIdOf(o.asset));
    if (meta.kind === 'hdri') return null;
    return (await glbInfo(modelPath)).nodes.map(sanitizeNodeName);
  } catch {
    return null;
  }
}

/** The machine's outer shells (default parts of a cutaway or ghost), or null for a model that is not from the kit. */
export function kitShells(o: Pick<SceneObject, 'kit'>): string[] | null {
  if (!o.kit) return null;
  try {
    return kitMechanism(o.kit.type, o.kit.params ?? {}).shells;
  } catch {
    return null;
  }
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return d[b.length];
}

/** "did you mean" plus the list of real names, with numbered runs (chain-link-000 … 095) shortened. */
export function unknownPartHint(name: string, names: string[]): string {
  const low = name.toLowerCase();
  const close = names.filter((n) => distance(low, n.toLowerCase()) <= 2 || n.toLowerCase().includes(low) || low.includes(n.toLowerCase()));
  const runs = new Map<string, string[]>();
  const shown: string[] = [];
  for (const n of names) {
    const m = /^(.*?)(\d{2,})$/.exec(n);
    if (!m) {
      shown.push(n);
      continue;
    }
    if (!runs.has(m[1])) {
      runs.set(m[1], []);
      shown.push(m[1]);
    }
    runs.get(m[1])!.push(n);
  }
  const list = shown.slice(0, 40).map((n) => {
    const r = runs.get(n);
    return r ? (r.length > 1 ? `${r[0]} … ${r[r.length - 1]}` : r[0]) : n;
  });
  const mean = close.length ? ` (did you mean ${close.slice(0, 4).map((c) => `"${c}"`).join(' or ')}?)` : '';
  return `${mean}. Its parts: ${list.join(', ')}${shown.length > 40 ? ', …' : ''}`;
}
