import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { projectDir } from '../config.ts';
import { STEPS, approveStep, createProject, loadProject, type Step } from '../project/state.ts';
import type { ServerOptions } from '../server.ts';
import { toolResult } from './util.ts';

/** How long the user has to answer an approval prompt. */
const APPROVAL_TIMEOUT_MS = 30 * 60_000;

export const NO_APPROVAL_CHANNEL =
  'Cannot ask the user for approval: this MCP client does not support elicitation. ' +
  'Configure the client to require the user\'s approval for every approve_step call and start the server with ' +
  '--approval=client (see docs/codex-setup.md). Until then, steps cannot be approved.';

function supportsFormElicitation(server: McpServer): boolean {
  const el = server.server.getClientCapabilities()?.elicitation as { form?: object; url?: object } | undefined;
  if (!el) return false;
  // An empty elicitation capability predates modes and means form support.
  return el.form !== undefined || el.url === undefined;
}

async function approveTool(server: McpServer, opts: ServerOptions, id: string, step: Step): Promise<CallToolResult> {
  return toolResult(async () => {
    const state = await loadProject(id);
    const status = state.steps[step].status;
    if (status !== 'draft' && status !== 'stale') {
      throw new Error(`Cannot approve "${step}": it is ${status} (only draft or stale steps can be approved)`);
    }
    if (opts.approval === 'client') {
      // The client is configured to make the user approve this very tool call.
      return approveStep(id, step);
    }
    if (!supportsFormElicitation(server)) throw new Error(NO_APPROVAL_CHANNEL);
    const answer = await server.server.elicitInput(
      {
        mode: 'form',
        message: `Approve ${step} for ${id}?`,
        requestedSchema: {
          type: 'object',
          properties: {
            approve: {
              type: 'boolean',
              title: `Approve ${step}`,
              description: `Approving lets the next step start.${status === 'stale' ? ' (This step was re-done after an earlier change.)' : ''}`,
            },
          },
          required: ['approve'],
        },
      },
      { timeout: APPROVAL_TIMEOUT_MS },
    );
    if (answer.action === 'accept' && answer.content?.approve === true) return approveStep(id, step);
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
        'Asks the USER to approve a draft or stale step; the user answers, not the model. Call it only after showing the user ' +
        'the step\'s result. Returns the new project state, or "Not approved by user".',
      inputSchema: { id: z.string(), step: z.enum(STEPS as [Step, ...Step[]]) },
    },
    ({ id, step }) => approveTool(server, opts, id, step),
  );
}

