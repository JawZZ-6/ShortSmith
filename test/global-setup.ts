import { buildPages } from '../scripts/build-page.ts';

/**
 * Builds the render page and the bakery script once per test run so browser tests always use current code.
 * The build swaps into dist/ atomically, so a render running from this folder at the same time is not disturbed.
 */
export default async function setup() {
  await buildPages({ quiet: true });
}
