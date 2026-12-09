import type { Attach, Scene, SceneObject } from '../scene/schema.ts';

/** three.js's GLTFLoader renames nodes this way (PropertyBinding.sanitizeNodeName); scene node names match the result. */
export function sanitizeNodeName(name: string): string {
  return name.replace(/\s/g, '_').replace(/[[\].:/]/g, '');
}

/** The hold of an object active at time t, if any. */
export function activeAttach(o: SceneObject, t: number, duration: number): Attach | undefined {
  return o.attach?.find((a) => t >= a.from && t < (a.until ?? duration + 1));
}

/** Order to apply holds in: an object after every object it can be held by. Assumes no loops (validated). */
export function attachOrder(scene: Scene): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const o = scene.objects.find((x) => x.id === id);
    for (const a of o?.attach ?? []) visit(a.to);
    if (o?.attach?.length) order.push(id);
  };
  for (const o of scene.objects) visit(o.id);
  return order;
}

