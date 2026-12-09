import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { STALE_MESSAGE, UPDATED_MESSAGE, createBuildGuard, hashSources } from '../../src/version.ts';

let root: string;
const SOURCES = ['render-page/main.ts', 'src/runtime/evaluate.ts'];

async function build(contents: Record<string, string>) {
  for (const [rel, text] of Object.entries(contents)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), text);
  }
  await mkdir(path.join(root, 'dist'), { recursive: true });
  await writeFile(path.join(root, 'dist', 'build.json'), JSON.stringify({ hash: hashSources(root, SOURCES), sources: SOURCES, builtAt: 'now' }));
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'shortsmith-version-'));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('server / render page version guard', () => {
  it('passes when the page was built from the code the server loaded', async () => {
    await build({ 'render-page/main.ts': 'a', 'src/runtime/evaluate.ts': 'b' });
    const guard = createBuildGuard(root);
    expect(() => guard.check()).not.toThrow();
    expect(guard.info()).toMatchObject({ version: '1.2.3', upToDate: true });
  });

  it('tells the user to restart Codex when the page is rebuilt while the server runs', async () => {
    await build({ 'render-page/main.ts': 'a', 'src/runtime/evaluate.ts': 'b' });
    const guard = createBuildGuard(root);
    await build({ 'render-page/main.ts': 'a2', 'src/runtime/evaluate.ts': 'b' });
    expect(() => guard.check()).toThrow(UPDATED_MESSAGE);
    expect(UPDATED_MESSAGE).toMatch(/Restart Codex/);
    expect(guard.info()).toMatchObject({ upToDate: false, problem: UPDATED_MESSAGE });
  });

  it('asks for a rebuild when the page is older than the code the server starts with', async () => {
    await build({ 'render-page/main.ts': 'a', 'src/runtime/evaluate.ts': 'b' });
    await writeFile(path.join(root, 'src/runtime/evaluate.ts'), 'b-changed');
    const guard = createBuildGuard(root);
    expect(() => guard.check()).toThrow(STALE_MESSAGE);
    expect(STALE_MESSAGE).toContain('npm run build:page');
  });

  it('does not block when there is no build.json (older builds)', async () => {
    const guard = createBuildGuard(root);
    expect(() => guard.check()).not.toThrow();
  });
});
