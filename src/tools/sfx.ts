import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerOptions } from '../server.ts';
import { importSfx, searchSfx, SFX_CATEGORIES } from '../sfx/library.ts';
import { toolResult } from './util.ts';

export function registerSfxTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'sfx_search',
    {
      title: 'Search the sound-effects library',
      description:
        'Searches ~/shortsmith/sfx: the free CC0 seed pack shortsmith synthesizes (impact-soft, impact-wood, impact-heavy, whoosh-soft, ' +
        "whoosh-fast, pop, click, ding, ambience-wind, ambience-water, ambience-room) plus the user's imported sounds. An empty query " +
        'lists everything. Returns { sounds: [{ id, name, category, tags, durationSec, license, file }] }. Use the id in scene.json ' +
        'audio.sfx / audio.ambience / audio.impacts.',
      inputSchema: {
        query: z.string().optional().describe('Words such as "impact wood" or "whoosh"'),
        category: z.enum(SFX_CATEGORIES).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ query, category }) => toolResult(async () => ({ sounds: await searchSfx({ query, category }) })),
  );

  server.registerTool(
    'sfx_import',
    {
      title: 'Import a sound effect',
      description:
        "Adds a sound file the user downloaded (absolute path to .wav, .mp3, .ogg, .flac or .m4a, for example from Kenney's CC0 " +
        'audio packs) to the sound library as a 48 kHz WAV, with its licence recorded. Only import sounds whose licence allows use ' +
        'in videos, and ask the user for the licence if unsure. Returns { sound }.',
      inputSchema: {
        path: z.string().min(1).describe('Absolute path of the sound file'),
        name: z.string().min(1),
        tags: z.array(z.string()),
        category: z.enum(SFX_CATEGORIES),
        license: z.string().min(1).describe('For example CC0-1.0 or CC-BY-4.0'),
        sourceUrl: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (input) => toolResult(async () => ({ sound: await importSfx(input) })),
  );
}
