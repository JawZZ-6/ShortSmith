// First: records the code this server loaded, to catch a render page rebuilt under it (see version.ts).
import './version.ts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAssetPlanTools } from './tools/asset-plan.ts';
import { registerAssetTools } from './tools/assets.ts';
import { registerNarrationTools } from './tools/narration.ts';
import { registerProjectTools } from './tools/project.ts';
import { registerRenderTools } from './tools/render.ts';
import { registerSceneTools } from './tools/scene.ts';
import { registerScriptTools } from './tools/script.ts';
import { registerStoryboardTools } from './tools/storyboard.ts';
import { registerStyleTools } from './tools/style.ts';
import { registerSfxTools } from './tools/sfx.ts';
import { registerKitTools } from './tools/kit.ts';
import { registerWorldTools } from './tools/world.ts';
import { registerGateTools } from './tools/gate.ts';

export interface ServerOptions {
  /**
   * How approve_step gets the user's consent.
   * 'elicit' (default): ask the user through MCP elicitation; refuse when the client cannot.
   * 'client': the MCP client is configured to require the user's approval for every approve_step call.
   */
  approval?: 'elicit' | 'client';
}

export const VERSION = '0.1.0';

export function createServer(opts: ServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: 'shortsmith', version: VERSION },
    {
      instructions:
        'shortsmith turns a scene.json into preview frames and a vertical MP4. Steps run in order ' +
        '(script, narration, storyboard, assets, scene, render) and each must be approved by the user before the next.',
    },
  );
  registerProjectTools(server, opts);
  registerScriptTools(server, opts);
  registerNarrationTools(server, opts);
  registerStoryboardTools(server, opts);
  registerStyleTools(server, opts);
  registerAssetTools(server, opts);
  registerAssetPlanTools(server, opts);
  registerKitTools(server, opts);
  registerWorldTools(server, opts);
  registerSceneTools(server, opts);
  registerGateTools(server, opts);
  registerSfxTools(server, opts);
  registerRenderTools(server, opts);
  return server;
}

export function parseArgs(argv: string[]): ServerOptions {
  const opts: ServerOptions = {};
  for (const arg of argv) {
    if (arg === '--approval=client') opts.approval = 'client';
    else if (arg === '--approval=elicit') opts.approval = 'elicit';
    else throw new Error(`Unknown argument: ${arg} (supported: --approval=elicit|client)`);
  }
  return opts;
}

export async function main(argv: string[]): Promise<void> {
  const server = createServer(parseArgs(argv));
  await server.connect(new StdioServerTransport());
}
