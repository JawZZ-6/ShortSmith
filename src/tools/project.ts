import { z } from 'zod';
import { findBlender } from '../assets/blender.ts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { projectDir, videosDir } from '../config.ts';
import { STEPS, approveStep, assertApprovable, createProject, loadProject, type Step } from '../project/state.ts';
import type { ServerOptions } from '../server.ts';
import { NO_FORM_HINT, askUserYesNo, supportsFormElicitation } from './elicit.ts';
import { toolResult } from './util.ts';
import { assertDraftCurrent, assertUpstreamUnchanged } from '../project/inputs.ts';
import { describeForApproval } from '../project/describe.ts';
import { buildGuard } from '../version.ts';
import { gpuTier, modelTriangleBudget, sceneTriangleBudget } from '../gpu-tier.ts';

/** Project files the model may read back with project_file. */
const READABLE = ['script.md', 'storyboard.json', 'assets.json', 'scene.json', 'style.json', 'physics.json', 'audio/words.json', 'costs.json', 'state.json'];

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
    const details = await describeForApproval(id, step);
    const yes = await askUserYesNo(server, `Approve ${step} for ${id}?${details ? `\n\n${details}` : ''}`, {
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
      message: `Not approved by user. Ask the user what to change. ${NO_FORM_HINT}`,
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
      description:
        `Returns the project state: language and the status of each step (${STEPS.join(' → ')}): pending | draft | approved | stale. ` +
        'Also { shortsmith: { version, server, page, upToDate, problem? } }: when upToDate is false, tell the user the problem (usually: restart Codex). ' +
        'And { sources: { polypizza, blender } }: whether the free Poly Pizza key and Blender are set up (plan with what is available). ' +
        'And { gpu: { tier, modelTriangles, sceneTriangles } }: "high" on a dedicated graphics card, with the triangle limits the warnings use.',
      inputSchema: { id: z.string().describe('Project id from project_create') },
      annotations: { readOnlyHint: true },
    },
    ({ id }) =>
      toolResult(async () => ({
        ...(await loadProject(id)),
        shortsmith: buildGuard.info(),
        sources: { polypizza: !!process.env.POLYPIZZA_API_KEY?.trim(), blender: findBlender() !== null },
        gpu: { tier: gpuTier(), modelTriangles: modelTriangleBudget(), sceneTriangles: sceneTriangleBudget() },
      })),
  );

  server.registerTool(
    'project_list',
    {
      title: 'List video projects',
      description:
        'Lists the video projects, newest first: { projects: [{ id, createdAt, next, steps }] } where next is the first step that ' +
        'is not approved ("done" when all are). Use it to resume work on a video.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      toolResult(async () => {
        let names: string[] = [];
        try {
          names = await readdir(videosDir());
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
        const projects = [];
        for (const name of names) {
          try {
            const st = await loadProject(name);
            const next = STEPS.find((s) => st.steps[s].status !== 'approved') ?? 'done';
            projects.push({ id: st.id, createdAt: st.createdAt, next, steps: Object.fromEntries(STEPS.map((s) => [s, st.steps[s].status])) });
          } catch {
            // Not a project folder.
          }
        }
        projects.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return { projects };
      }),
  );

  server.registerTool(
    'project_file',
    {
      title: 'Read a project file',
      description: `Returns { file, content } of one of the project's text files: ${READABLE.join(', ')}.`,
      inputSchema: { id: z.string(), file: z.string() },
      annotations: { readOnlyHint: true },
    },
    ({ id, file }) =>
      toolResult(async () => {
        if (!READABLE.includes(file)) throw new Error(`"${file}" is not readable here; use one of: ${READABLE.join(', ')}`);
        await loadProject(id);
        const abs = path.join(projectDir(id), file);
        try {
          return { file: abs, content: await readFile(abs, 'utf8') };
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`${file} does not exist yet in ${id}`);
          throw err;
        }
      }),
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

