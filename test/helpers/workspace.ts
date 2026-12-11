import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProject } from '../../src/project/state.ts';
import { projectDir } from '../../src/config.ts';

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

/** A temp workspace (path has a space and é) with the fixture library copied in. Sets SHORTSMITH_HOME. */
export async function setupWorkspace(label = 'ws'): Promise<{ home: string; cleanup: () => Promise<void> }> {
  const prev = process.env.SHORTSMITH_HOME;
  const home = await mkdtemp(path.join(tmpdir(), `shortsmith ${label} é `));
  await cp(path.join(FIXTURES, 'library'), path.join(home, 'library'), { recursive: true });
  await cp(path.join(FIXTURES, 'materials'), path.join(home, 'materials'), { recursive: true });
  process.env.SHORTSMITH_HOME = home;
  return {
    home,
    cleanup: async () => {
      if (prev === undefined) delete process.env.SHORTSMITH_HOME;
      else process.env.SHORTSMITH_HOME = prev;
      await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function basicScene(): any {
  return JSON.parse(readFileSync(path.join(FIXTURES, 'scenes', 'basic.json'), 'utf8'));
}

/** Gives a scene a world (the built-in backdrop), so the no-void rule passes. Returns the same scene. */
export function withWorld(scene: any): any {
  scene.objects.push({ id: 'world', custom: 'backdrop', transform: { position: [0, 0, 0] } });
  return scene;
}

/** Creates a project and writes scene.json (an object, or raw text). Returns the project id. */
export async function makeProject(scene: unknown, name = 'fixture'): Promise<string> {
  const state = await createProject(name);
  const text = typeof scene === 'string' ? scene : JSON.stringify(scene, null, 2);
  await writeFile(path.join(projectDir(state.id), 'scene.json'), text, 'utf8');
  return state.id;
}
