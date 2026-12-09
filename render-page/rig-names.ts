/**
 * Names for imported rigs, shared by the bakery page and its tests (pure functions, no three.js).
 */

/** Clip names exporters give every clip, which say nothing about the motion ("mixamo.com", "Take 001", …). */
const GENERIC_CLIP = /^(mixamo\.com|take\s*0*\d*|unreal take|animation|default take|armature\|.*mixamo\.com.*|armature\|take.*)$/i;

/**
 * Clip names for an imported file: generic exporter names become the file's base name ("Walking.fbx" → "Walking"),
 * and duplicates get " 2", " 3"… so a character can hold clips from many Mixamo downloads.
 */
export function clipNames(names: string[], fileName: string): string[] {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Clip';
  const seen = new Map<string, number>();
  return names.map((raw) => {
    const name = !raw.trim() || GENERIC_CLIP.test(raw.trim()) ? base : raw;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return n ? `${name} ${n + 1}` : name;
  });
}

/**
 * The part of a bone name that identifies the joint across Mixamo rigs: "mixamorigHips", "mixamorig1:Hips" and
 * "mixamorig2Hips" (three.js strips the colon) are all "hips".
 */
export function boneKey(name: string): string {
  return name.replace(/^mixamorig\d*:?/i, '').toLowerCase();
}

/**
 * Matches target bones to source bones by boneKey. Throws a readable error when the rigs don't share Mixamo bone names
 * (retargeting would silently freeze the target in its rest pose).
 */
export function matchBones(target: string[], source: string[]): Map<string, string> {
  const byKey = new Map(source.map((n) => [boneKey(n), n]));
  const map = new Map<string, string>();
  for (const t of target) {
    const s = byKey.get(boneKey(t));
    if (s) map.set(t, s);
  }
  const hasHips = target.some((t) => boneKey(t) === 'hips') && byKey.has('hips');
  if (!hasHips || map.size < Math.min(10, target.length * 0.6)) {
    const show = (a: string[]) => a.slice(0, 8).join(', ') + (a.length > 8 ? ', …' : '');
    throw new Error(
      `the two rigs don't share Mixamo bone names, so clips can't be copied (matched ${map.size} of ${target.length} bones). ` +
        `Target bones: ${show(target)}. Source bones: ${show(source)}. Both need Mixamo names such as "mixamorigHips".`,
    );
  }
  return map;
}
