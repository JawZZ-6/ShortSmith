import type { ModelStats } from './bakery.ts';

/**
 * A "flat card": a picture on a plane (a galaxy photo, a cloud, a planet image). It looks like a cut-out the moment the
 * camera moves or the card turns, which is exactly the flat, fake look the user complained about.
 */
export function flatCardWarning(name: string, stats: ModelStats | undefined): string | null {
  if (!stats) return null;
  const dims = [stats.height_m, stats.width_m, stats.depth_m];
  const big = Math.max(...dims);
  const thin = Math.min(...dims);
  if (big <= 0 || stats.triangles > 64 || thin > big * 0.02) return null;
  return (
    `"${name}" is a flat card (${stats.triangles} triangles, almost no depth): a picture on a plane looks flat as soon as ` +
    'the camera moves. Build it in 3D instead: a galaxy or star field with the built-in "galaxy" / "starfield" effects ' +
    '(scene-author skill), a planet as a textured sphere, a cloud or nebula from several soft layers at different depths.'
  );
}
