import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { assertCanRun, loadProject, markDraft } from '../project/state.ts';
import { previewFrames } from '../render/preview.ts';
import { renderVideo } from '../render/video.ts';
import { scenePath } from '../scene/validate.ts';
import type { ServerOptions } from '../server.ts';
import { hashFile, toolResult } from './util.ts';

export function registerRenderTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'preview_frames',
    {
      title: 'Render preview frames',
      description:
        'Renders still PNGs of the scene at the given times (seconds) into previews/t<seconds>.png, for the scene checkpoint. ' +
        'Returns { files, webglRenderer, warning? }. Needs the assets step approved.',
      inputSchema: { id: z.string(), times: z.array(z.number().min(0)).min(1).max(12).describe('Times in seconds, e.g. [0, 4.2, 9]') },
      annotations: { readOnlyHint: false },
    },
    ({ id, times }) =>
      toolResult(async () => {
        assertCanRun(await loadProject(id), 'scene');
        return previewFrames(id, times);
      }),
  );

  server.registerTool(
    'render_video',
    {
      title: 'Render the final MP4',
      description:
        'Renders the approved scene to out/final.mp4 (H.264 + AAC). Long renders send progress notifications; returns once the file ' +
        'is written: { file, durationSec, webglRenderer, warning? }. Needs the scene step approved and scene.json unchanged since.',
      inputSchema: { id: z.string() },
    },
    ({ id }, extra) =>
      toolResult(async () => {
        const state = await loadProject(id);
        assertCanRun(state, 'render');
        const hash = await hashFile(scenePath(id));
        if (state.steps.scene.approvedHash && state.steps.scene.approvedHash !== hash) {
          throw new Error('scene.json changed since it was approved; run validate_scene and ask the user to approve the scene again');
        }
        const token = extra._meta?.progressToken;
        let lastSent = -1;
        const result = await renderVideo(id, (done, total) => {
          if (token === undefined) return;
          // About 100 updates per render, plus the last frame.
          if (done !== total && done - lastSent < Math.max(1, Math.floor(total / 100))) return;
          lastSent = done;
          void extra
            .sendNotification({
              method: 'notifications/progress',
              params: { progressToken: token, progress: done, total, message: `Rendered frame ${done}/${total}` },
            })
            .catch(() => {});
        });
        await markDraft(id, 'render', hash);
        return result;
      }),
  );
}
