import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/**
 * Added to every "Not approved" answer: an approval form that never appeared is almost always Codex's Full access mode,
 * which declines MCP forms automatically.
 */
export const NO_FORM_HINT =
  'If no approval form appeared, the client declined it automatically: in Codex, "Full access" mode declines MCP forms (ask the ' +
  'user to switch this chat to a mode that asks for approval); in Claude Code, forms only appear in an interactive session, not ' +
  'in `claude -p` (ask the user to run it interactively). Then call this tool again. Never treat a chat message as the approval. ' +
  '(See docs/codex-setup.md or docs/claude-code-setup.md.)';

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

export interface FormOption {
  value: string;
  title: string;
}

/**
 * Asks the user to pick one option per field through an MCP form. Resolves the picked values, or null when the
 * user declined or cancelled.
 */
export async function askUserChoices(
  server: McpServer,
  message: string,
  fields: Record<string, { title: string; description?: string; options: FormOption[]; default: string }>,
): Promise<Record<string, string> | null> {
  const properties: Record<string, object> = {};
  for (const [key, f] of Object.entries(fields)) {
    properties[key] = {
      type: 'string',
      title: f.title,
      ...(f.description ? { description: f.description } : {}),
      oneOf: f.options.map((o) => ({ const: o.value, title: o.title })),
      default: f.default,
    };
  }
  const answer = await server.server.elicitInput(
    { mode: 'form', message, requestedSchema: { type: 'object', properties, required: Object.keys(fields) } as never },
    { timeout: PROMPT_TIMEOUT_MS },
  );
  if (answer.action !== 'accept' || !answer.content) return null;
  const out: Record<string, string> = {};
  for (const key of Object.keys(fields)) {
    const v = answer.content[key];
    out[key] = typeof v === 'string' && fields[key].options.some((o) => o.value === v) ? v : fields[key].default;
  }
  return out;
}
