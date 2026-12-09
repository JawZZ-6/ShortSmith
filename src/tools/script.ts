import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { projectDir } from '../config.ts';
import { draftFromFiles } from '../project/inputs.ts';
import { loadProject } from '../project/state.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';

/** Narration pace used for duration estimates (spec §6.1). */
export const WORDS_PER_MINUTE = 150;

export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Writes a project file atomically (temp file + rename). */
export async function writeProjectFile(projectId: string, rel: string, content: string | Buffer): Promise<string> {
  const file = path.join(projectDir(projectId), rel);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, file);
  return file;
}

export function registerScriptTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'save_script',
    {
      title: 'Save the narration script',
      description:
        'Saves the narration text (exactly what the voice will say; no stage directions) to script.md and marks the script step ' +
        'as a draft for the user to approve. Returns { file, words, estimatedSec } (150 words per minute). Saving changed text ' +
        'after approval makes narration and later steps stale.',
      inputSchema: { id: z.string(), text: z.string().describe('The narration text') },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, text }) =>
      toolResult(async () => {
        await loadProject(id);
        const clean = text.replace(/\r\n/g, '\n').trim();
        const words = countWords(clean);
        if (words === 0) throw new Error('The script is empty');
        const file = await writeProjectFile(id, 'script.md', clean + '\n');
        await draftFromFiles(id, 'script');
        return { file, words, estimatedSec: Math.round((words / WORDS_PER_MINUTE) * 600) / 10 };
      }),
  );
}
