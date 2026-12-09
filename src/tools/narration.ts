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
        'The free default voice is Kokoro, which runs on this computer (the first run downloads its model, about 90 MB). ' +
        'Paid voices (ElevenLabs) first show the user the cost and ask them to confirm it; the per-video budget is enforced. Returns ' +
        '{ file, words, durationSec, usd, provider, voice, warning? }. The user listens to the file at the narration checkpoint. ' +
        'Needs the script step approved.',
      inputSchema: { id: z.string(), voice: z.string().optional().describe(
        'Provider voice id; omit for the configured default. Kokoro voices: af_heart (default), af_bella, af_nicole, am_michael, am_fenrir, bf_emma, bm_george and more (a* American, b* British; *f female, *m male)',
      ) },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    ({ id, voice }) => toolResult(() => runNarrate(server, id, voice ? { voice } : {})),
  );
}
