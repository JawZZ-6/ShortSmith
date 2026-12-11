import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { projectDir } from '../config.ts';
import { mediaDuration } from '../media/probe.ts';
import { draftFromFiles, prepareStep } from '../project/inputs.ts';
import { parseWordsFile } from '../scene/schema.ts';
import { formatPath } from '../scene/validate.ts';
import type { ServerOptions } from '../server.ts';
import { StoryboardSchema, checkStoryboard } from '../storyboard/schema.ts';
import { writeProjectFile } from './script.ts';
import { toolResult } from './util.ts';
import { storyboardStyleWarnings, styleBrief } from '../style/art.ts';
import { projectStyle } from '../style/store.ts';

const NO_STYLE_STORYBOARD =
  'no style is set: choose the look with the user first (style_list, project_set_style). The style decides the scenery, ' +
  'the lighting and which models fit, so a storyboard without one has to be redone when the look changes.';

export function registerStoryboardTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'save_storyboard',
    {
      title: 'Save the storyboard (checkpoint 3)',
      description:
        'Validates and saves storyboard.json: { version: 1, shots: [{ id, from, to, narration, onScreen, camera: { type: ' +
        'static|orbit|dolly|follow|crane|frame, note? }, assets: ["duck", ...] }] }. Shots must start at 0, follow each other with no ' +
        'gaps or overlaps, and end after the last spoken word (cut on word boundaries from audio/words.json). Shots of 2-6 s ' +
        'are recommended (warnings otherwise). Set the style first: shots are checked against its scenery rules and the result ' +
        "carries the style's brief (style). Returns { ok, errors, warnings, file?, style? }; when ok the storyboard step becomes a " +
        'draft for the user to approve. Needs the narration approved.',
      inputSchema: { id: z.string(), storyboard: z.unknown() },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, storyboard }) =>
      toolResult(async () => {
        await prepareStep(id, 'storyboard');
        const parsed = StoryboardSchema.safeParse(storyboard);
        if (!parsed.success) {
          return { ok: false, errors: parsed.error.issues.map((i) => ({ path: formatPath(i.path), message: i.message })), warnings: [] };
        }
        const dir = projectDir(id);
        const narrationSec = await mediaDuration(path.join(dir, 'audio', 'narration.wav'));
        const words = parseWordsFile(JSON.parse(await readFile(path.join(dir, 'audio', 'words.json'), 'utf8')));
        const lastWordEnd = words.length ? words[words.length - 1].end : 0;
        const { errors, warnings } = checkStoryboard(parsed.data, narrationSec, lastWordEnd);
        const style = await projectStyle(id);
        if (style) warnings.push(...storyboardStyleWarnings(style, parsed.data));
        const brief = style ? { style: styleBrief(style, 'storyboard') } : { styleNote: NO_STYLE_STORYBOARD };
        if (errors.length) return { ok: false, errors, warnings, ...brief };
        const file = await writeProjectFile(id, 'storyboard.json', JSON.stringify(parsed.data, null, 2) + '\n');
        await draftFromFiles(id, 'storyboard');
        return { ok: true, errors, warnings, file, narrationSec: Math.round(narrationSec * 1000) / 1000, ...brief };
      }),
  );
}
