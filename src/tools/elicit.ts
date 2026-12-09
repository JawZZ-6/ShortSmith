import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/**
 * Added to every "Not approved" answer: an approval form that never appeared is almost always Codex's Full access mode,
 * which declines MCP forms automatically.
 */
export const NO_FORM_HINT =
  'If no approval form appeared, the client declined it automatically: in Codex, "Full access" mode declines MCP forms. Ask the ' +
  'user to switch this chat to a mode that asks for approval (not Full access), then call this tool again. Never treat a chat ' +
  'message as the approval. (See docs/codex-setup.md.)';

/** How long the user has to answer a prompt. */
export const PROMPT_TIMEOUT_MS = 30 * 60_000;

export function supportsFormElicitation(server: McpServer): boolean {
  const el = server.server.getClientCapabilities()?.elicitation as { form?: object; url?: object } | undefined;
  if (!el) return false;
  // An empty elicitation capability predates modes and means form support.
  return el.form !== undefined || el.url === undefined;
}

/**
 * Asks the user a yes/no question through an MCP form elicitation. Resolves true only when the user accepted
 * the form with the box ticked; decline, cancel or an unticked box are false.
 */
export async function askUserYesNo(server: McpServer, message: string, field: { title: string; description?: string }): Promise<boolean> {
  const answer = await server.server.elicitInput(
    {
      mode: 'form',
      message,
      requestedSchema: {
        type: 'object',
        properties: { approve: { type: 'boolean', title: field.title, ...(field.description ? { description: field.description } : {}) } },
        required: ['approve'],
      },
    },
    { timeout: PROMPT_TIMEOUT_MS },
  );
  return answer.action === 'accept' && answer.content?.approve === true;
}
