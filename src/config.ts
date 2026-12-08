import os from 'node:os';
import path from 'node:path';

/** Workspace root: env SHORTSMITH_HOME, else ~/shortsmith. Holds library/ and videos/. */
export function workspaceRoot(): string {
  const env = process.env.SHORTSMITH_HOME;
  return path.resolve(env && env.trim() !== '' ? env : path.join(os.homedir(), 'shortsmith'));
}

export function libraryDir(): string {
  return path.join(workspaceRoot(), 'library');
}

export function videosDir(): string {
  return path.join(workspaceRoot(), 'videos');
}

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Throws unless `id` is a safe slug (no path separators, no `..`). */
export function assertSafeId(id: string, what = 'id'): void {
  if (typeof id !== 'string' || !ID_RE.test(id)) {
    throw new Error(`Invalid ${what} "${id}": use lowercase letters, digits and dashes`);
  }
}

export function projectDir(id: string): string {
  assertSafeId(id, 'project id');
  return path.join(videosDir(), id);
}
