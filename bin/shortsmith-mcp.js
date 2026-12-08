#!/usr/bin/env node
// Entry point for the shortsmith MCP server (stdio). Needs Node >= 22.18 (runs the TypeScript sources directly).
import { main } from '../src/server.ts';

main(process.argv.slice(2)).catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
