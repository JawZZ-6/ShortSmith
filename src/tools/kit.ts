import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { addUsed, assertPlanApproved } from '../assets/project-assets.ts';
import { libraryDir } from '../config.ts';
import { ensureKitMaterials } from '../kit/textures.ts';
import { ensureKitAsset } from '../kit/library.ts';
import { KIT_TYPES, kitHash, kitMechanism, kitParamsSchema, type KitType } from '../kit/registry.ts';
import { prepareStep } from '../project/inputs.ts';
import { mechanismEvents } from '../runtime/mechanism.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';

const ABOUT: Record<KitType, string> = {
  'engine-4t-single':
    'A four-stroke single-cylinder engine (air-cooled, one overhead camshaft, two valves with rocker arms, chain-driven cam), ' +
    'built from real measurements; defaults are a typical 150 cc commuter bike engine. Origin on the crankshaft axis; the ' +
    'crank axis is +Z (the engine\'s side), the cylinder points up (+Y), intake on the -X side, exhaust on +X, the cam chain on the -Z side.',
};

function unitOf(key: string): string {
  if (/Mm$/.test(key)) return 'mm';
  if (/(Btdc|Abdc|Bbdc|Atdc)$/.test(key)) return 'crank degrees';
  if (/Teeth$/.test(key)) return 'teeth';
  if (key === 'compression') return ':1';
  return '';
}

/** Parameters of a kit type: default, unit, and the allowed range. */
function describeParams(type: KitType) {
  const schema = kitParamsSchema(type) as unknown as z.ZodObject<Record<string, z.ZodType>>;
  const defaults = schema.parse({}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(schema.shape).map(([k, v]) => {
      const inner = (v as unknown as { def: { innerType?: { minValue?: number; maxValue?: number } } }).def.innerType;
      return [k, { default: defaults[k], unit: unitOf(k), min: inner?.minValue, max: inner?.maxValue }];
    }),
  );
}

/** Machines from the part kit (design 2026-12-10 §1-2). */
export function registerKitTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'kit_list',
    {
      title: 'List the machines in the part kit',
      description:
        'Lists the machines the part kit builds from real measurements (every machine part of a how-it-works video comes from ' +
        'here): each type, what it is, its parameters (default, unit, range), its part names with plain-English labels (use the ' +
        'names in reveals and label anchors), its casings (what cutaways open by default) and its events (moments such as spark ' +
        'or intake-open, for timing). Free. Returns { types: [{ type, about, params, parts, shells, events }] }.',
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    () =>
      toolResult(async () => ({
        types: KIT_TYPES.map((type) => {
          const def = kitMechanism(type, {});
          const parts = Object.fromEntries(Object.entries(def.labels).filter(([k]) => !/^chain-link-/.test(k)));
          return { type, about: ABOUT[type], params: describeParams(type), parts, shells: def.shells, events: def.events.map((e) => e.name) };
        }),
      })),
  );

  server.registerTool(
    'asset_build_kit',
    {
      title: 'Build a machine from the part kit',
      description:
        'Builds a machine from the part kit (see kit_list) with these parameters and adds it to the video; the approved asset ' +
        'plan must have a "kit" item of this type. Each computer builds a machine once and reuses it. In scene.json, use it as ' +
        'an object with "kit": { "type", "params" } (not "asset"), drive it with a "mechanisms" entry, and refer to its parts by ' +
        'the names returned here. The first build on a computer downloads the kit\'s free CC0 materials (textures from ambientCG, studio ' +
        'lighting from Poly Haven) once. Free. Returns { assetId, type, params, parts, labels, stats, thumb, materials: { downloaded } }.',
      inputSchema: {
        id: z.string().describe('Project id'),
        type: z.enum(KIT_TYPES),
        params: z.record(z.string(), z.unknown()).optional().describe('Parameters; defaults for any left out'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, type, params }) =>
      toolResult(async () => {
        await prepareStep(id, 'assets');
        const plan = await assertPlanApproved(id);
        if (!plan.plan!.items.some((it) => it.action === 'kit' && it.kitType === type)) {
          throw new Error(`The approved asset plan has no kit item of type "${type}". Add one (save_asset_plan, action "kit") and get the plan approved again.`);
        }
        const meta = await ensureKitAsset(type, params ?? {});
        // Real materials (textures and studio lighting), downloaded once per computer, here and never at render time.
        const materials = await ensureKitMaterials();
        await addUsed(id, { assetId: meta.id, origin: 'procedural', usd: 0 });
        const def = kitMechanism(type, params ?? {});
        const parts = Object.keys(def.rest).filter((n) => !/^chain-link-/.test(n));
        const labels = Object.fromEntries(parts.map((n) => [n, def.labels[n] ?? n]));
        return { assetId: meta.id, type, hash: kitHash(type, params ?? {}), params: def.params, parts, labels, stats: meta.stats, thumb: path.join(libraryDir(), meta.id, 'thumb.png'), materials };
      }),
  );

  server.registerTool(
    'mechanism_events',
    {
      title: 'When things happen in a machine',
      description:
        'Times of a machine\'s events (TDC and BDC, the four strokes, valves opening and closing, spark) for rpm keys over a ' +
        'duration, so the storyboard and scene can make narration words land on them: choose rpm keys, check the times, adjust. ' +
        'rpm keys: [{ at: seconds, rpm }], linear between keys, held before the first and after the last. phaseDeg: crank angle ' +
        'at t = 0 (0 = TDC, start of the intake stroke). Use the same keys in scene.json "mechanisms". Cue sounds and overlays ' +
        'on an event with "atEvent": "<mechanism id>.<event>#<n>". Returns { events: [{ name, time, index }] }.',
      inputSchema: {
        type: z.enum(KIT_TYPES),
        params: z.record(z.string(), z.unknown()).optional(),
        rpm: z.array(z.strictObject({ at: z.number().min(0), rpm: z.number().min(0) })).min(1),
        duration: z.number().positive().max(600),
        phaseDeg: z.number().optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    ({ type, params, rpm, duration, phaseDeg }) =>
      toolResult(async () => ({ events: mechanismEvents(kitMechanism(type, params ?? {}), rpm, duration, phaseDeg ?? 0).map((e) => ({ ...e, time: Math.round(e.time * 1000) / 1000 })) })),
  );
}
