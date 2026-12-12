import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Step } from '../project/state.ts';
import { askUserYesNo, supportsFormElicitation } from '../tools/elicit.ts';
import { remaining } from './ledger.ts';

export const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * Gets the user's OK for a paid call (spec §8): refuses without asking when it would exceed the budget,
 * passes free calls, and otherwise asks the user through an MCP elicitation. Only an explicit yes is 'ok'.
 */
export async function confirmSpend(
  server: McpServer,
  id: string,
  _step: Step,
  what: string,
  cost: number,
): Promise<'ok' | { refused: string }> {
  const left = await remaining(id);
  if (cost > left + 1e-9) {
    return {
      refused: `Budget left: ${usd(left)}, this needs ${usd(cost)}. Raise the budget (budgetUsd in state.json or SHORTSMITH_BUDGET_USD) or spend less.`,
    };
  }
  if (cost <= 0) return 'ok';
  if (!supportsFormElicitation(server)) {
    return {
      refused:
        'Cannot ask the user to confirm this cost: the MCP client does not support elicitation. Allow MCP elicitations in the client ' +
        '(Codex: approval_policy.granular.mcp_elicitations = true, see docs/codex-setup.md; Claude Code: run it interactively, not with claude -p).',
    };
  }
  const yes = await askUserYesNo(server, `${what} will cost about ${usd(cost)} (budget left ${usd(left)}). Go ahead?`, {
    title: `Spend about ${usd(cost)}`,
    description: 'Tick to approve this paid call.',
  });
  return yes ? 'ok' : { refused: 'The user did not approve the cost. Nothing was spent.' };
}
