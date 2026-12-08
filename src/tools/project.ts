import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { projectDir } from '../config.ts';
import { STEPS, createProject, loadProject } from '../project/state.ts';
import type { ServerOptions } from '../server.ts';
import { errorResult, toolResult } from './util.ts';

export function registerProjectTools(server: McpServer, _opts: ServerOptions): void {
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
      description: 'Records the USER\'s approval of a step. Never call this on your own judgment.',
      inputSchema: { id: z.string(), step: z.enum(STEPS as [string, ...string[]]) },
    },
    async () => errorResult('approve_step is not available yet'),
  );
}
