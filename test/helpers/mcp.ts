import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ClientCapabilities } from '@modelcontextprotocol/sdk/types.js';
import { createServer, type ServerOptions } from '../../src/server.ts';

export async function connect(opts: ServerOptions = {}, capabilities: ClientCapabilities = {}) {
  const server = createServer(opts);
  const client = new Client({ name: 'test-client', version: '0.0.0' }, { capabilities });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    client,
    server,
    async call(name: string, args: Record<string, unknown>) {
      const res = await client.callTool({ name, arguments: args });
      const text = (res.content as { type: string; text: string }[]).map((c) => c.text).join('\n');
      return { isError: !!res.isError, text, json: () => JSON.parse(text) };
    },
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
