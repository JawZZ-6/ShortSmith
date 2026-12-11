import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { gateStatus, overrideGate, QUESTIONS, reviewFrames } from '../gate/lock.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';

const AnswerSchema = z.strictObject({
  yes: z.boolean(),
  evidence: z.string().describe('What is on screen that backs the answer (at least 12 characters), e.g. "the carb hangs 10 cm over the bench"'),
  fix: z.string().optional().describe('Required for a "no": what you will change'),
});

const questionList = Object.entries(QUESTIONS)
  .map(([k, q]) => `${k}: ${q}`)
  .join(' ');

/** The quality gate's tools (design 2026-12-10 quality gate §2-3). */
export function registerGateTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'review_frames',
    {
      title: 'Score the preview frames',
      description:
        'The quality gate\'s scorecard. After preview_frames passes its measured checks, open and look at EVERY preview file, ' +
        'compare it with the reference stills this tool returns, and answer for each frame, honestly, with evidence naming ' +
        `what is on screen: ${questionList} (real, reference and materials only in real machine videos). A "no" needs a fix. ` +
        'Scene approval and the final render stay locked until the measured report and this scorecard both pass for the ' +
        'current scene. A failing scorecard (or report) is one of three rounds: fix, preview again, score again. After the ' +
        'third failure (stop: true), stop and tell the person plainly what you could not fix, with the frames. Returns ' +
        '{ pass, roundsLeft, stop?, message, references, failing }.',
      inputSchema: {
        id: z.string(),
        frames: z
          .array(z.strictObject({ file: z.string().describe('A file from preview_frames'), answers: z.record(z.string(), AnswerSchema) }))
          .min(1),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, frames }) => toolResult(() => reviewFrames(id, frames)),
  );

  server.registerTool(
    'gate_status',
    {
      title: 'Quality gate status',
      description:
        'Where the quality gate stands for the current scene: the measured report, the scorecard, failed rounds, rounds left ' +
        'and the person\'s overrides. passed: true means the scene can be approved and the final rendered.',
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    ({ id }) => toolResult(() => gateStatus(id)),
  );

  server.registerTool(
    'gate_override',
    {
      title: "Record the person's override of the quality gate",
      description:
        'ONLY when the person told you in chat, in their own words, to use the scene (or the refused asset plan) anyway. Pass ' +
        'their words verbatim in userWords. Never call this on your own judgement, to save time, or because the rounds ran ' +
        'out: then you report to the person and wait. what: "scene" unlocks the current scene (a later change needs the gate ' +
        'again); "plan" lets the last refused asset plan be saved as it was.',
      inputSchema: {
        id: z.string(),
        what: z.enum(['scene', 'plan']),
        userWords: z.string().min(3).describe("The person's message, verbatim"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, what, userWords }) =>
      toolResult(async () => {
        const { hash } = await overrideGate(id, what, userWords);
        return { recorded: true, what, hash, words: userWords };
      }),
  );
}
