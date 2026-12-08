import { build } from 'vite';

/** Builds the render page once per test run so browser tests always use current code. */
export default async function setup() {
  await build({ configFile: new URL('../vite.config.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), logLevel: 'error' });
}
