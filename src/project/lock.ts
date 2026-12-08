/**
 * In-process async locks, one queue per key. The MCP SDK runs tool calls concurrently and a client may send several at
 * once (three downloads, two paid generations), so every read-modify-write of a project file and every
 * check-budget-then-spend sequence runs under a lock. Keys used: `state:<id>`, `assets:<id>`, `costs:<id>`,
 * `spend:<id>`. Code holding one key may take another, never the reverse order (spend → costs, assets → state).
 */
const tails = new Map<string, Promise<void>>();

export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const tail = prev.then(() => mine);
  tails.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}
