/** Every assembly the kit can build (dependency-free, so the browser bundles can import it). */
export const KIT_TYPES = ['engine-4t-single'] as const;
export type KitType = (typeof KIT_TYPES)[number];

export function isKitType(t: string): t is KitType {
  return (KIT_TYPES as readonly string[]).includes(t);
}
