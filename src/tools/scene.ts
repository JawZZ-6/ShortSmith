import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { draftFromFiles, prepareStep } from '../project/inputs.ts';
import { validateScene } from '../scene/validate.ts';
import type { ServerOptions } from '../server.ts';
import { writeProjectFile } from './script.ts';
import { toolResult } from './util.ts';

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
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id }) =>
      toolResult(async () => {
        await prepareStep(id, 'scene');
        const result = await validateScene(id);
        if (result.ok) await draftFromFiles(id, 'scene');
        return result;
      }),
  );

  server.registerTool(
    'save_scene',
    {
      title: 'Save and validate scene.json',
      description:
        'Writes the scene (the full scene.json object; see the scene-author skill for the schema) to the project and validates it ' +
        'like validate_scene. Returns { ok, errors[{path,message}] }; when ok the scene step becomes a draft. Then render ' +
        'preview_frames for the user. Needs the assets step approved.',
      inputSchema: { id: z.string(), scene: z.record(z.string(), z.unknown()) },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, scene }) =>
      toolResult(async () => {
        await prepareStep(id, 'scene');
        await writeProjectFile(id, 'scene.json', JSON.stringify(scene, null, 2) + '\n');
        const result = await validateScene(id);
        if (result.ok) await draftFromFiles(id, 'scene');
        return result;
      }),
  );
}
