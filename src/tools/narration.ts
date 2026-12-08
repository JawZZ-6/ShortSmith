import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { runNarrate } from '../narration/narrate.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';

export function registerNarrationTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'narrate',
    {
      title: 'Narrate the approved script',
      description:
        'Turns the approved script.md into audio/narration.wav (44.1 kHz mono) and audio/words.json (word timings for captions). ' +
        'Paid voices first show the user the cost and ask them to confirm it; the per-video budget is enforced. Returns ' +
        '{ file, words, durationSec, usd, provider, voice, warning? }. The user listens to the file at the narration checkpoint. ' +
        'Needs the script step approved.',
      inputSchema: { id: z.string(), voice: z.string().optional().describe('Provider voice id; omit for the configured default') },
    },
    ({ id, voice }) => toolResult(() => runNarrate(server, id, voice ? { voice } : {})),
  );
}
