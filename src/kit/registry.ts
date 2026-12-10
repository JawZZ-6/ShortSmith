import { createHash } from 'node:crypto';
import type { z } from 'zod';
import { Engine4tParams, engine4tMechanism } from './engine-4t.ts';
import type { MechanismDef } from './types.ts';

/** Every assembly the kit can build. */
export const KIT_TYPES = ['engine-4t-single'] as const;
export type KitType = (typeof KIT_TYPES)[number];

export function isKitType(t: string): t is KitType {
  return (KIT_TYPES as readonly string[]).includes(t);
}

export function kitParamsSchema(type: KitType): z.ZodType<Record<string, unknown>> {
  switch (type) {
    case 'engine-4t-single':
      return Engine4tParams as unknown as z.ZodType<Record<string, unknown>>;
  }
}

/** The mechanism of an assembly with these parameters (throws a zod error naming a bad field). */
export function kitMechanism(type: KitType, params: unknown): MechanismDef {
  switch (type) {
    case 'engine-4t-single':
      return engine4tMechanism((params ?? {}) as Record<string, unknown>);
  }
}

function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
  return v;
}

/** 12 hex characters identifying a type and its parameters (defaults applied), for the library cache. */
export function kitHash(type: KitType, params: unknown): string {
  const full = kitParamsSchema(type).parse(params ?? {});
  return createHash('sha256').update(JSON.stringify(sorted({ type, params: full }))).digest('hex').slice(0, 12);
}
