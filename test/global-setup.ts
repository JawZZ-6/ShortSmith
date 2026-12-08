import { build } from 'vite';

const config = (name: string) => new URL(`../${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

/** Builds the render page and the bakery script once per test run so browser tests always use current code. */
export default async function setup() {
  await build({ configFile: config('vite.config.ts'), logLevel: 'error' });
  await build({ configFile: config('vite.bake.config.ts'), logLevel: 'error' });
}
