import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { confirmSpend } from '../../src/cost/confirm.ts';
import { record } from '../../src/cost/ledger.ts';
import { createProject } from '../../src/project/state.ts';
import { setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let close: (() => Promise<void>) | undefined;
beforeEach(async () => {
  ws = await setupWorkspace('confirm');
  delete process.env.SHORTSMITH_BUDGET_USD;
});
afterEach(async () => {
  await close?.();
  close = undefined;
  await ws.cleanup();
});

async function serverWith(reply: ElicitResult | null) {
  const server = new McpServer({ name: 't', version: '0' });
  const client = new Client({ name: 'c', version: '0' }, { capabilities: reply ? { elicitation: { form: {} } } : {} });
  const prompts: string[] = [];
  if (reply) {
    client.setRequestHandler(ElicitRequestSchema, async (req) => {
      prompts.push(req.params.message);
      return reply;
    });
  }
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  close = async () => {
    await client.close();
    await server.close();
  };
  return { server, prompts };
}

describe('confirmSpend', () => {
  it('accept + true → ok, and the prompt names the cost and budget left', async () => {
    const { id } = await createProject('c');
    const { server, prompts } = await serverWith({ action: 'accept', content: { approve: true } });
    expect(await confirmSpend(server, id, 'narration', 'Narration (ElevenLabs, 400 chars)', 0.032)).toBe('ok');
    expect(prompts).toEqual(['Narration (ElevenLabs, 400 chars) will cost about $0.03 (budget left $5.00). Go ahead?']);
  });

  it.each([
    ['decline', { action: 'decline' } as ElicitResult],
    ['cancel', { action: 'cancel' } as ElicitResult],
    ['unticked', { action: 'accept', content: { approve: false } } as ElicitResult],
  ])('%s → refused', async (_label, reply) => {
    const { id } = await createProject('c');
    const { server } = await serverWith(reply);
    const res = await confirmSpend(server, id, 'narration', 'x', 1);
    expect(res).toMatchObject({ refused: expect.stringContaining('did not approve') });
  });

  it('over the remaining budget → refused without asking', async () => {
    const { id } = await createProject('c');
    await record(id, 'assets', 'earlier', 4.5);
    const { server, prompts } = await serverWith({ action: 'accept', content: { approve: true } });
    const res = await confirmSpend(server, id, 'assets', 'Meshy model', 0.6);
    expect((res as { refused: string }).refused).toContain('Budget left: $0.50, this needs $0.60');
    expect(prompts).toHaveLength(0);
  });

  it('$0 → ok without asking', async () => {
    const { id } = await createProject('c');
    const { server, prompts } = await serverWith({ action: 'decline' });
    expect(await confirmSpend(server, id, 'narration', 'fake voice', 0)).toBe('ok');
    expect(prompts).toHaveLength(0);
  });

  it('a paid call with a client that cannot elicit → refused with how to fix', async () => {
    const { id } = await createProject('c');
    const { server } = await serverWith(null);
    const res = await confirmSpend(server, id, 'narration', 'x', 0.1);
    expect((res as { refused: string }).refused).toMatch(/elicitation/);
  });
});
