import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { hashFiles, prepareStep } from '../project/inputs.ts';
import { markDraft } from '../project/state.ts';
import { previewFrames } from '../render/preview.ts';
import { renderVideo } from '../render/video.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';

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
        await prepareStep(id, 'scene');
        return previewFrames(id, times);
      }),
  );

  server.registerTool(
    'render_video',
    {
      title: 'Render the MP4 (final or quick draft)',
      description:
        'Renders the approved scene to out/final.mp4 (H.264 + AAC). Long renders send progress notifications; returns once the file ' +
        'is written: { file, durationSec, webglRenderer, warning? }. Needs the scene step approved and scene.json unchanged since. ' +
        'draft: true renders a quick check instead: half resolution, 15 fps, no motion blur, to out/draft.mp4, with the full audio ' +
        '(about 4-10x faster). A draft needs only the assets approved, does not change the render step, and never touches final.mp4: ' +
        'offer one at the scene checkpoint so the user can judge timing and motion before the slow final render.',
      inputSchema: {
        id: z.string(),
        draft: z.boolean().optional().describe('Quick draft render to out/draft.mp4 (half res, 15 fps, no motion blur)'),
      },
    },
    ({ id, draft }, extra) =>
      toolResult(async () => {
        await prepareStep(id, draft ? 'scene' : 'render');
        const hash = await hashFiles(id, ['scene.json']);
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
        }, { draft });
        if (draft) return result;
        await markDraft(id, 'render', hash);
        return result;
      }),
  );
}
