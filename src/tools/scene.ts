import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { assertCanRun, loadProject, markDraft } from '../project/state.ts';
import { scenePath, validateScene } from '../scene/validate.ts';
import type { ServerOptions } from '../server.ts';
import { hashFile, toolResult } from './util.ts';

export function registerSceneTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'validate_scene',
    {
      title: 'Validate scene.json',
      description:
        'Checks the project\'s scene.json: schema, that every lib: asset exists and is not corrupt, that shots tile the video ' +
        'with no gaps/overlaps and fit its duration, and that object references resolve. Returns { ok, errors[{path,message}] }. ' +
        'When ok, the scene step becomes draft (ready for the user to approve). Needs the assets step approved.',
      inputSchema: { id: z.string() },
    },
    ({ id }) =>
      toolResult(async () => {
        assertCanRun(await loadProject(id), 'scene');
        const result = await validateScene(id);
        if (result.ok) await markDraft(id, 'scene', await hashFile(scenePath(id)));
        return result;
      }),
  );
}
