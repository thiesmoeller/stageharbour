import type { PartDefinition } from '../definition.js';
import { STARTER_PART_IDS, STARTER_PARTS } from './parts.js';

type PartNames = Pick<PartDefinition, 'name' | 'category'>;
type StarterKey = keyof typeof STARTER_PART_IDS;

const englishNames: Record<StarterKey, PartNames> = {
  brace: { name: 'Triangular brace', category: 'Braces' },
  deckLeg: { name: 'Plug-in leg', category: 'Platforms' },
  deck: { name: 'Stage deck', category: 'Platforms' },
  wall: { name: 'Wall panel', category: 'Walls' },
  table: { name: 'Table', category: 'Furniture' },
  door: { name: 'Door', category: 'Walls' },
  chair: { name: 'Chair', category: 'Furniture' },
  person: { name: 'Person', category: 'Performers' },
  speaker: { name: 'Speaker', category: 'Technical equipment' },
  box: { name: 'Crate', category: 'Props' },
  stair: { name: 'Stairs', category: 'Platforms' },
  floatingPlatform: { name: 'Floating platform', category: 'Platforms' },
  solidPlatform: { name: 'Solid platform', category: 'Platforms' },
  pipeClothFlat: { name: 'Fabric-covered pipe frame', category: 'Walls' },
  braceBallast: { name: 'Ballasted triangular brace', category: 'Braces' },
  slidingWindow: { name: 'Sliding window', category: 'Walls' },
  sceneryHinge: { name: 'Theatre loose-pin hinge (DIN 56923)', category: 'Technical equipment' },
  mannequinMale: { name: 'Mannequin (male)', category: 'Performers' },
  mannequinFemale: { name: 'Mannequin (female)', category: 'Performers' },
  mannequinChild: { name: 'Mannequin (child)', category: 'Performers' },
  audienceChair: { name: 'Audience chair', category: 'Furniture' },
};

const namesById = new Map(
  (Object.keys(englishNames) as StarterKey[]).map(key => [STARTER_PART_IDS[key], englishNames[key]]),
);
const defaultsById = new Map(STARTER_PARTS.map(part => [part.id, part]));

/** Translate shipped names by ID. A workspace revision can supply its own name or category. */
export function starterPartNames(part: Pick<PartDefinition, 'id' | 'name' | 'category'>, language: 'en' | 'de'): PartNames {
  const defaults = defaultsById.get(part.id);
  const english = namesById.get(part.id);
  if (language === 'de' || !defaults || !english) return { name: part.name, category: part.category };
  return {
    name: part.name === defaults.name ? english.name : part.name,
    category: part.category === defaults.category ? english.category : part.category,
  };
}
