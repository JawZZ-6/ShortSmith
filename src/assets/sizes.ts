import type { ModelStats } from './bakery.ts';

/**
 * Typical real heights (metres) of common things, for a sanity check on models as they are added: a duck the size of a
 * bus, or a person 20 cm tall, ruins every shot it is in. Matched on whole words of the name and tags.
 */
const TYPICAL: [string[], number, number][] = [
  [['duck', 'duckling'], 0.08, 0.45],
  [['cat', 'kitten'], 0.2, 0.5],
  [['dog', 'puppy'], 0.25, 1],
  [['monkey', 'chimp', 'chimpanzee'], 0.3, 1.2],
  [['horse'], 1.4, 2.2],
  [['cow'], 1.2, 1.8],
  [['elephant'], 2.4, 4],
  [['giraffe'], 4, 6],
  [['person', 'human', 'man', 'woman', 'astronaut', 'soldier'], 1.5, 2],
  [['child', 'kid'], 0.9, 1.5],
  [['car', 'sedan', 'taxi'], 1.2, 2],
  [['truck', 'lorry'], 2.4, 4.5],
  [['bus'], 2.8, 4.5],
  [['bicycle', 'bike'], 0.9, 1.3],
  [['chair'], 0.7, 1.2],
  [['table', 'desk'], 0.6, 1.1],
  [['door'], 1.9, 2.5],
  [['house', 'cottage'], 4, 12],
  [['tree'], 2.5, 40],
  [['mug', 'cup'], 0.06, 0.16],
  [['apple', 'orange'], 0.05, 0.11],
  [['bottle'], 0.12, 0.45],
  [['banana'], 0.03, 0.25],
  [['lighthouse'], 10, 60],
];

export function sizeWarning(name: string, tags: string[] | undefined, stats: ModelStats | undefined): string | null {
  if (!stats || stats.height_m <= 0) return null;
  const words = new Set(
    [name, ...(tags ?? [])]
      .join(' ')
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter(Boolean),
  );
  for (const [keys, lo, hi] of TYPICAL) {
    const key = keys.find((k) => words.has(k));
    if (!key) continue;
    const h = stats.height_m;
    if (h < lo / 3 || h > hi * 3) {
      return (
        `"${name}" is ${fmt(h)} tall, but a real ${key} is about ${fmt(lo)}-${fmt(hi)}: it will look ${h < lo ? 'tiny' : 'giant'} ` +
        'next to anything else. Re-import it with heightM set to its real height (or scale it in the scene), unless it is meant to be a toy or a statue.'
      );
    }
    return null;
  }
  return null;
}

const fmt = (m: number) => (m < 1 ? `${Math.round(m * 100)} cm` : `${Math.round(m * 10) / 10} m`);
