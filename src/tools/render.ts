import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { hashFiles, prepareStep } from '../project/inputs.ts';
import { approveStep, markDraft } from '../project/state.ts';
import { finalRenderApprovesItself } from '../project/checkpoints.ts';
import { FRAME_RATES, RESOLUTIONS, type FrameRate, type OutputChoice, type Resolution } from '../render/browser.ts';
import { previewFrames } from '../render/preview.ts';
import { voidFrames, voidFramesWarning } from '../render/frame-check.ts';
import { renderVideo } from '../render/video.ts';
import { loadScene } from '../scene/validate.ts';
import { writeCredits } from '../world/credits.ts';
import type { ServerOptions } from '../server.ts';
import { askUserChoices, supportsFormElicitation } from './elicit.ts';
import { assertGatePassed } from '../gate/lock.ts';
import { toolResult } from './util.ts';

const RESOLUTION_LABELS: Record<Resolution, string> = {
  '720p': '720p (720×1280): fastest, softer',
  '1080p': '1080p (1080×1920): standard for Shorts',
  '1440p': '1440p (1440×2560): sharper, about 2× slower',
  '4k': '4K (2160×3840): sharpest, about 4× slower',
};
const FPS_LABELS: Record<FrameRate, string> = {
  24: '24 fps: film look',
  30: '30 fps: standard',
  60: '60 fps: extra smooth, 2× slower',
};

export const NO_OUTPUT_FORM =
  'This chat cannot show the resolution form (in Codex, "Full access" mode declines MCP forms). Ask the user which resolution ' +
  `(${Object.keys(RESOLUTIONS).join(', ')}) and frame rate (${FRAME_RATES.join(', ')} fps) they want for the final video, ` +
  'then call render_video again with resolution and fps set to their answer.';

/** The final's resolution and frame rate: what the call gave, else what the user picks on a form. */
async function chooseOutput(server: McpServer, id: string, resolution?: Resolution, fps?: FrameRate): Promise<OutputChoice> {
  if (resolution && fps) return { resolution, fps };
  if (!supportsFormElicitation(server)) throw new Error(NO_OUTPUT_FORM);
  const scene = await loadScene(id);
  const sceneFps = (FRAME_RATES as readonly number[]).includes(scene.format.fps) ? String(scene.format.fps) : '30';
  const picked = await askUserChoices(
    server,
    `Approve the final render of ${id}: pick the resolution and frame rate, then accept to start it (decline to go back). ` +
      'Higher settings look sharper or smoother but take longer to render.',
    {
      resolution: {
        title: 'Resolution',
        options: (Object.keys(RESOLUTIONS) as Resolution[]).map((r) => ({ value: r, title: RESOLUTION_LABELS[r] })),
        default: resolution ?? '1080p',
      },
      fps: {
        title: 'Frame rate',
        options: FRAME_RATES.map((f) => ({ value: String(f), title: FPS_LABELS[f] })),
        default: fps ? String(fps) : sceneFps,
      },
    },
  );
  if (!picked) throw new Error('The final render was cancelled: no resolution and frame rate were chosen. Nothing was rendered.');
  return { resolution: picked.resolution as Resolution, fps: Number(picked.fps) as FrameRate };
}

export function registerRenderTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'preview_frames',
    {
      title: 'Render preview frames',
      description:
        'Renders still PNGs of the scene into previews/t<seconds>.png, for the scene checkpoint: the gated frames the server ' +
        'always judges (the middle of every shot, the end of every reveal, the middle of every label or arrow) plus any times ' +
        'you add. Every frame is measured (fill, floating parts, contrast, captions over the subject, black void, and for real ' +
        'machine videos surface detail and detail for distance) into previews/quality.json. Returns { files, gated, quality: ' +
        '{ pass, real, failing: [{ time, file, checks }] }, framing, webglRenderer, warning?, voidFrames?, voidWarning? }. Fix ' +
        'every failing check (each says what to change) and preview again before showing anything to the user; then look at ' +
        'every file and score it with review_frames. Needs the assets step approved.',
      inputSchema: { id: z.string(), times: z.array(z.number().min(0)).max(12).default([]).describe('Extra times in seconds beyond the gated frames, e.g. [0, 9]') },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, times }) =>
      toolResult(async () => {
        await prepareStep(id, 'scene');
        const result = await previewFrames(id, times);
        const empty = await voidFrames(result.files);
        if (!empty.length) return result;
        return { ...result, voidFrames: empty, voidWarning: voidFramesWarning(empty) };
      }),
  );

  server.registerTool(
    'render_video',
    {
      title: 'Render the MP4 (final or quick draft)',
      description:
        'Renders the approved scene to out/final.mp4 (H.264 + AAC). Before a final render the user picks its resolution ' +
        `(${Object.keys(RESOLUTIONS).join(', ')}; the shape stays vertical 9:16) and frame rate (${FRAME_RATES.join(', ')} fps) on a form; ` +
        'leave resolution and fps out so the form shows. Pass them only with what the user already told you (or when the form ' +
        'cannot show and the tool asks you to). That form is the user\'s approval of the final: when the render finishes the ' +
        'render step is approved, with no approve_step. Long renders send progress notifications; returns once the file is written: ' +
        '{ file, durationSec, width, height, fps, webglRenderer, warning? }. Needs the scene step approved and scene.json ' +
        'unchanged since. draft: true renders a quick check instead: half resolution, 15 fps, no motion blur, to out/draft.mp4, ' +
        'with the full audio (about 4-10x faster), with no form. A draft needs only the assets approved, does not change the ' +
        'render step, and never touches final.mp4: offer one at the scene checkpoint so the user can judge timing and motion ' +
        'before the slow final render.',
      inputSchema: {
        id: z.string(),
        draft: z.boolean().optional().describe('Quick draft render to out/draft.mp4 (half res, 15 fps, no motion blur)'),
        resolution: z
          .enum(Object.keys(RESOLUTIONS) as [Resolution, ...Resolution[]])
          .optional()
          .describe("Final only: the user's chosen resolution. Leave out to ask the user on a form."),
        fps: z
          .union(FRAME_RATES.map((f) => z.literal(f)) as unknown as [z.ZodLiteral<24>, z.ZodLiteral<30>, z.ZodLiteral<60>])
          .optional()
          .describe("Final only: the user's chosen frame rate. Leave out to ask the user on a form."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, draft, resolution, fps }, extra) =>
      toolResult(async () => {
        await prepareStep(id, draft ? 'scene' : 'render');
        // Drafts are for checking timing and motion; only the final is held to the quality gate.
        if (!draft) await assertGatePassed(id, 'render');
        const hash = await hashFiles(id, ['scene.json']);
        const output = draft ? undefined : await chooseOutput(server, id, resolution, fps);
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
        }, { draft, output });
        if (draft) return result;
        // Credits for J's-world models (CC BY needs them in the description).
        const credits = await writeCredits(id, await loadScene(id));
        await markDraft(id, 'render', hash);
        // The user approved this final on the resolution form (or named its settings in chat): no second approval.
        if (finalRenderApprovesItself()) await approveStep(id, 'render', hash);
        return credits
          ? { ...(result as object), credits, creditsNote: 'Paste out/credits.txt into the video description: the CC BY models need it.' }
          : result;
      }),
  );
}
