import { createHash } from 'node:crypto';
import type { z } from 'zod';
import { Engine4tParams, engine4tMechanism } from './engine-4t.ts';
import type { MechanismDef } from './types.ts';

import type { KitType } from './kinds.ts';

export { KIT_TYPES, isKitType, type KitType } from './kinds.ts';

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

/**
 * The builder's version per kit type. Bump it whenever a builder's meshes change, so every PC's cached build of that
 * type stops matching and is rebuilt on next use (layout changes are caught by hashing the rest poses too).
 */
export const KIT_BUILD_VERSION: Record<KitType, string> = { 'engine-4t-single': '1' };

/**
 * 12 hex characters identifying a type, its parameters (defaults applied), the builder version and the layout (rest
 * poses), for the library cache: a build made by an older builder or layout never matches.
 */
export function kitHash(type: KitType, params: unknown, build: string = KIT_BUILD_VERSION[type]): string {
  const full = kitParamsSchema(type).parse(params ?? {});
  const rest = kitMechanism(type, full).rest;
  return createHash('sha256').update(JSON.stringify(sorted({ type, params: full, build, rest }))).digest('hex').slice(0, 12);
}
