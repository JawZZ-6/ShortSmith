import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerOptions } from '../server.ts';
import { defaultInbox, installWorld, worldStatus } from '../world/install.ts';
import { loadManifest } from '../world/manifest.ts';
import { ensurePlaceMaterials, placeMaterialFiles } from '../world/places.ts';
import { toolResult } from './util.ts';

const inbox = z
  .string()
  .min(1)
  .optional()
  .describe('Folder holding the Sketchfab downloads (default: <workspace>/world-inbox). Pass the folder the user named.');

/** J's world (design 2026-12-11): the fixed pack of downloaded models, prepared once per computer. */
export function registerWorldTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'world_status',
    {
      title: "Check J's world (the fixed pack of models)",
      description:
        "Lists every slot of J's world (J's bikes, garage, props, gear): installed, out of date, ready to install, " +
        'missing (with the Sketchfab page to download it from), changed (the download differs from the tested one) or refused ' +
        '(wrong licence, or a download without credit data), and whether the outdoor places\' textures are here. Free, reads only. ' +
        'Returns { inbox, slots: [{ slot, state, assetId?, file?, message }], places }.',
      inputSchema: { inbox },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    (args) =>
      toolResult(async () => {
        const dir = args.inbox ?? defaultInbox();
        const missing = placeMaterialFiles().missing;
        return {
          inbox: dir,
          slots: await worldStatus(dir),
          places: missing.length ? `not downloaded yet (${missing.join(', ')}): world_install fetches them` : 'ready: road, track and trail, midday, sunset and overcast skies',
        };
      }),
  );

  server.registerTool(
    'world_install',
    {
      title: "Install J's world from the downloads",
      description:
        "Prepares each downloaded model of J's world with its tested Blender prep recipe (scale, moving parts and pivots, logo " +
        'removal; never new shapes) and installs it in the library under its slot name, e.g. "bike-naked". Slots already ' +
        'installed and current are skipped. Also downloads, once, the outdoor places\' free textures (ambientCG, CC0) and skies ' +
        '(Poly Haven, CC0). Needs Blender. Free. Returns { installed, upToDate, problems: [{ slot, message }], places, next }.',
      inputSchema: {
        inbox,
        only: z.array(z.string().min(1)).optional().describe('Only these slots (default: every slot).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    (args) =>
      toolResult(async () => {
        const ids = loadManifest().slots.map((s) => s.id);
        const unknown = (args.only ?? []).filter((s) => !ids.includes(s));
        if (unknown.length) throw new Error(`Unknown slot(s): ${unknown.join(', ')}. The slots are: ${ids.join(', ')}.`);
        const dir = args.inbox ?? defaultInbox();
        const rep = await installWorld(dir, { only: args.only });
        let places: string;
        try {
          const { downloaded } = await ensurePlaceMaterials();
          places = downloaded.length ? `downloaded ${downloaded.join(', ')}` : 'ready';
        } catch (err) {
          places = (err as Error).message;
          rep.problems.push({ slot: 'places', message: places });
        }
        const next = rep.problems.length
          ? `Fix the problems listed, putting downloads (the glTF .glb from each Sketchfab page) in ${dir}, then run world_install again.`
          : 'Done.';
        return { ...rep, places, next };
      }),
  );
}
