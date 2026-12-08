import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { projectDir } from '../config.ts';
import { STEPS, approveStep, assertApprovable, createProject, loadProject, type Step } from '../project/state.ts';
import type { ServerOptions } from '../server.ts';
import { askUserYesNo, supportsFormElicitation } from './elicit.ts';
import { toolResult } from './util.ts';
import { assertDraftCurrent, assertUpstreamUnchanged } from '../project/inputs.ts';

export const NO_APPROVAL_CHANNEL =
  'Cannot ask the user for approval: this MCP client does not support elicitation. ' +
  'Configure the client to require the user\'s approval for every approve_step call and start the server with ' +
  '--approval=client (see docs/codex-setup.md). Until then, steps cannot be approved.';

async function approveTool(server: McpServer, opts: ServerOptions, id: string, step: Step): Promise<CallToolResult> {
  return toolResult(async () => {
    const state = await loadProject(id);
    assertApprovable(state, step);
    await assertDraftCurrent(state, step);
    await assertUpstreamUnchanged(state, step);
    const shown = state.steps[step].inputHash;
    if (opts.approval === 'client') {
      // The client is configured to make the user approve this very tool call.
      return approveStep(id, step, shown);
    }
    if (!supportsFormElicitation(server)) throw new Error(NO_APPROVAL_CHANNEL);
    const yes = await askUserYesNo(server, `Approve ${step} for ${id}?`, {
      title: `Approve ${step}`,
      description: `Approving lets the next step start.${shown ? ` (version ${shown.slice(0, 8)})` : ''}`,
    });
    if (yes) {
      // The files may have changed while the user was looking at the prompt.
      await assertDraftCurrent(await loadProject(id), step);
      return approveStep(id, step, shown);
    }
    return {
      approved: false,
      message:
        'Not approved by user. Ask the user what to change. (If no prompt ever appeared, the client may be auto-rejecting ' +
        'MCP elicitations; see docs/codex-setup.md.)',
    };
  });
}

export function registerProjectTools(server: McpServer, opts: ServerOptions): void {
  server.registerTool(
    'project_create',
    {
      title: 'Create a video project',
      description: 'Creates a new video project folder (videos/<slug>/) with every step pending. Returns { id, dir }.',
      inputSchema: { name: z.string().min(1).describe('Human name for the video; it is slugified into the id') },
    },
    ({ name }) =>
      toolResult(async () => {
        const state = await createProject(name);
        return { id: state.id, dir: projectDir(state.id) };
      }),
  );

  server.registerTool(
    'project_status',
    {
      title: 'Project status',
      description: `Returns the project state: language and the status of each step (${STEPS.join(' → ')}): pending | draft | approved | stale.`,
      inputSchema: { id: z.string().describe('Project id from project_create') },
      annotations: { readOnlyHint: true },
    },
    ({ id }) => toolResult(() => loadProject(id)),
  );

  server.registerTool(
    'approve_step',
    {
      title: 'Approve a step (user only)',
      description:
        'Asks the USER to approve a draft step (a stale step must be redone first); the user answers, not the model. Call it only after showing the user ' +
        'the step\'s result. Returns the new project state, or "Not approved by user".',
      inputSchema: { id: z.string(), step: z.enum(STEPS as [Step, ...Step[]]) },
    },
    ({ id, step }) => approveTool(server, opts, id, step),
  );
}

