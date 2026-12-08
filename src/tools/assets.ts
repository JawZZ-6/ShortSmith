import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { searchLibrary } from '../library/search.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';

const Kind = z.enum(['object', 'environment', 'hdri', 'material', 'procedural']);

export function registerAssetTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'asset_search',
    {
      title: 'Search the asset library',
      description:
        'Searches the shared asset library by name and tags (always do this first: reuse beats downloading or generating). ' +
        'Returns { hits: [{ id, ref, name, kind, source, license, tags, score, thumb?, stats? }] }; use ref ("lib:<id>") in scene.json.',
      inputSchema: {
        query: z.string().describe('Words to look for, e.g. "duck" or "pond water"'),
        tags: z.array(z.string()).optional().describe('Only assets with all of these tags'),
        kind: Kind.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, tags, kind }) => toolResult(async () => ({ hits: await searchLibrary({ query, tags, kind }) })),
  );
}
