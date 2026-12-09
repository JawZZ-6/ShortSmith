import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Words that name an animal, a person or a creature. A model whose name or tags use one of them is "alive" for the
 * model-quality guardrails: Codex may not build it from code, whatever subject it claims.
 */
const LIVING_WORDS = [
  // people
  'person', 'people', 'human', 'man', 'men', 'woman', 'women', 'boy', 'girl', 'child', 'kid', 'baby', 'guy', 'lady',
  'hero', 'villain', 'soldier', 'warrior', 'knight', 'ninja', 'pirate', 'wizard', 'witch', 'king', 'queen', 'prince',
  'princess', 'farmer', 'chef', 'doctor', 'athlete', 'boxer', 'fighter', 'dancer',
  'character', 'npc', 'zombie', 'ghost', 'elf', 'dwarf', 'goblin', 'orc', 'troll', 'caveman', 'astronaut',
  // mammals
  'animal', 'creature', 'monkey', 'ape', 'gorilla', 'chimp', 'chimpanzee', 'orangutan', 'baboon', 'lemur', 'capuchin',
  'dog', 'puppy', 'cat', 'kitten', 'lion', 'tiger', 'leopard', 'cheetah', 'panther', 'jaguar', 'wolf', 'fox', 'bear',
  'panda', 'koala', 'kangaroo', 'deer', 'moose', 'elk', 'horse', 'pony', 'donkey', 'zebra', 'giraffe', 'elephant',
  'rhino', 'hippo', 'cow', 'bull', 'ox', 'buffalo', 'bison', 'pig', 'boar', 'sheep', 'lamb', 'goat', 'camel', 'llama',
  'alpaca', 'rabbit', 'bunny', 'hare', 'rat', 'hamster', 'squirrel', 'beaver', 'otter', 'raccoon',
  'hedgehog', 'sloth', 'skunk', 'badger', 'meerkat', 'hyena', 'antelope', 'gazelle',
  // birds
  'bird', 'duck', 'duckling', 'goose', 'swan', 'chicken', 'hen', 'rooster', 'chick', 'eagle', 'hawk', 'falcon', 'owl',
  'parrot', 'penguin', 'pigeon', 'crow', 'raven', 'sparrow', 'flamingo', 'peacock', 'ostrich', 'seagull', 'gull',
  'hummingbird', 'turkey',
  // water, reptiles, insects
  'fish', 'shark', 'whale', 'dolphin', 'octopus', 'squid', 'crab', 'lobster', 'shrimp', 'jellyfish', 'walrus',
  'turtle', 'tortoise', 'frog', 'toad', 'lizard', 'snake', 'crocodile', 'alligator', 'dinosaur', 'dino', 't-rex', 'trex',
  'raptor', 'insect', 'bee', 'wasp', 'ant', 'butterfly', 'moth', 'spider', 'beetle', 'snail', 'worm', 'dragon',
  'monster', 'alien', 'unicorn', 'mermaid',
];
const LIVING = new Set(LIVING_WORDS);

/** Words that make a living-sounding name a rigid object: a robot dog, a dog statue, a toy duck, a duck logo. */
const RIGID_WORDS = new Set([
  'robot', 'robotic', 'mech', 'mecha', 'android', 'droid', 'drone', 'cyborg', 'automaton', 'machine', 'statue', 'sculpture',
  'figurine', 'toy', 'plush', 'plushie', 'doll', 'puppet', 'rubber', 'lego', 'logo', 'icon', 'sign', 'poster', 'emblem',
  'badge', 'trophy', 'skeleton', 'fossil', 'bones', 'mannequin', 'scarecrow', 'snowman', 'balloon', 'kite', 'weathervane',
  'silhouette', 'cutout', 'sticker', 'carving', 'ornament', 'decoy', 'topiary', 'chess', 'piece',
]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .flatMap((w) => [w, ...w.split('-')])
    .filter(Boolean);
}

function singular(w: string): string {
  if (LIVING.has(w)) return w;
  if (w.endsWith('es') && LIVING.has(w.slice(0, -2))) return w.slice(0, -2);
  if (w.endsWith('s') && LIVING.has(w.slice(0, -1))) return w.slice(0, -1);
  return w;
}

/**
 * The living word in a model's name or tags ("monkey", "soldier"), or null. A rigid word anywhere (robot, statue, toy,
 * logo...) makes it an object, so "robot monkey" and "duck statue" are not alive.
 */
export function livingWord(name: string, tags: string[] = []): string | null {
  const all = words([name, ...tags].join(' ')).map(singular);
  if (all.some((w) => RIGID_WORDS.has(w))) return null;
  return all.find((w) => LIVING.has(w)) ?? null;
}

/** What the source file of an import says about itself: the tool that wrote it, and whether it has a skeleton and clips. */
export interface SourceFacts {
  generator: string | null;
  skinned: boolean;
  animated: boolean;
}

interface GltfHead {
  asset?: { generator?: string };
  skins?: unknown[];
  animations?: unknown[];
}

/** Reads the glTF JSON of a .glb or .gltf without loading the model. FBX files give null (they carry no generator we trust). */
export async function sourceFacts(file: string): Promise<SourceFacts | null> {
  const ext = path.extname(file).toLowerCase();
  if (ext !== '.glb' && ext !== '.gltf') return null;
  let json: GltfHead;
  try {
    const bytes = await readFile(file);
    if (ext === '.gltf') json = JSON.parse(bytes.toString('utf8'));
    else {
      if (bytes.length < 20 || bytes.readUInt32LE(0) !== 0x46546c67) return null;
      const len = bytes.readUInt32LE(12);
      json = JSON.parse(bytes.toString('utf8', 20, 20 + len));
    }
  } catch {
    return null;
  }
  return { generator: json.asset?.generator ?? null, skinned: (json.skins?.length ?? 0) > 0, animated: (json.animations?.length ?? 0) > 0 };
}

/**
 * True when the generator is a script exporter rather than a modelling tool or a store: three.js's GLTFExporter (what a
 * Node script that builds a model writes), glTF-Transform, or no generator at all. Blender, Mixamo-via-Blender, Sketchfab,
 * Quaternius and Poly Haven files name their tool.
 */
export function scriptWritten(facts: SourceFacts | null): boolean {
  if (!facts) return false;
  const g = facts.generator?.trim() ?? '';
  return g === '' || /GLTFExporter|gltf-transform|shortsmith|pygltflib|trimesh/i.test(g);
}
