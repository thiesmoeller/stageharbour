import type { PartDefinition, PartRef } from '../definition.js';
import { buildAudienceChairGeometry } from './audienceChairGeometry.js';
import { bakePodesteGeometry } from './bakePodeste.js';
import { buildMannequinGeometry, type MannequinFigureKind, type MannequinPose } from './mannequinGeometry.js';

const id = (serial: number) => `5a17e9a0-0000-4000-8000-${String(serial).padStart(12, '0')}`;

const LEG_HEIGHTS_MM = [200, 400, 600, 800, 1000, 1200];

/** Triangle of 40 × 40 Latte behind a wall: stile, floor rail and diagonal. */
export const STARTER_BRACE: PartDefinition = {
  id: id(1), revision: 2, name: 'Stützdreieck', category: 'Stützen',
  description: 'Dreieck aus Latte 40 × 40: Wandstiel, Bodenschwelle und Strebe. Betonplatten liegen sichtbar auf der Bodenschwelle; ab zwei Platten hält sie ein Spanngurt.',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 40, scope: 'placement', range: { min: 1, max: 10000 } },
    { key: 'T', label: 'Tiefe', type: 'length', default: 500, scope: 'variant', range: { min: 200, max: 1500 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 1200, scope: 'variant', range: { min: 300, max: 3000 } },
    { key: 'TO', label: 'Tiefe Altbestand', type: 'count', default: 0, scope: 'placement', range: { min: 0, max: 10000 } },
    { key: 'HO', label: 'Höhe Altbestand', type: 'count', default: 0, scope: 'placement', range: { min: 0, max: 10000 } },
    { key: 'ballast', label: 'Betonplatten', type: 'count', default: 0, scope: 'placement', values: [0, 1, 2] },
  ],
  variants: [
    { key: 'standard', label: '50 × 120 cm', values: { T: 500, H: 1200 } },
    { key: 'niedrig', label: '40 × 90 cm', values: { T: 400, H: 900 } },
    { key: 'hoch', label: '80 × 240 cm', values: { T: 800, H: 2400 } },
  ],
  derived: [
    { key: 'D', label: 'Wirksame Tiefe', formula: 'if(TO > 0, TO, T)' },
    { key: 'L', label: 'Wirksame Höhe', formula: 'if(HO > 0, HO, H)' },
    { key: 's', label: 'Lattenstärke', formula: 40 },
    { key: 'wandZ', label: 'Achse Wandstiel', formula: '-D / 2 + s / 2' },
    { key: 'spitzeZ', label: 'Achse Schwellenende', formula: 'D / 2 - s / 2' },
    { key: 'platte', label: 'Kante Betonplatte', formula: 400 },
    { key: 'platteH', label: 'Stärke Betonplatte', formula: 50 },
    { key: 'platteZ', label: 'Mitte der Platten', formula: 'max(-D / 2 + platte / 2, D / 2 - s - platte / 2)' },
    { key: 'gurtH', label: 'Höhe des Gurts', formula: 's + 2 * platteH' },
  ],
  bodies: [
    { kind: 'beam', key: 'stiel', label: 'Wandstiel', material: 'nadelholz-40x40', section: ['B', 's'], from: [0, 0, 'wandZ'], to: [0, 'L', 'wandZ'] },
    { kind: 'beam', key: 'schwelle', label: 'Bodenschwelle', material: 'nadelholz-40x40', section: ['B', 's'], from: [0, 's / 2', '-D / 2'], to: [0, 's / 2', 'D / 2'] },
    { kind: 'beam', key: 'strebe', label: 'Strebe', material: 'nadelholz-40x40', section: ['B', 's'], from: [0, 's / 2', 'spitzeZ'], to: [0, 'L - s / 2', 'wandZ'] },
    {
      kind: 'box', key: 'betonplatte', label: 'Betonplatte', material: 'concrete-400',
      size: ['platte', 'platteH', 'platte'], at: [0, 's + platteH / 2', 'platteZ'],
      repeat: { count: 'ballast', step: [0, 'platteH', 0], index: 'lage' },
    },
    {
      kind: 'box', key: 'gurt-oben', label: 'Spanngurt oben', material: 'spanngurt-25', displayOnly: true, when: 'ballast >= 2',
      size: ['platte + 4', 2, 25], at: [0, 'gurtH + 1', 'platteZ'],
    },
    {
      kind: 'box', key: 'gurt-seite', label: 'Spanngurt Seite', material: 'spanngurt-25', displayOnly: true, when: 'ballast >= 2',
      size: [2, 'gurtH + 2', 25], at: ['-platte / 2 - 1', 'gurtH / 2 + 1', 'platteZ'],
      repeat: { count: 2, step: ['platte + 2', 0, 0] },
    },
  ],
  connectors: [
    { key: 'wand', label: 'Wandseite', kind: 'brace-mount', at: [0, 0, '-D / 2'], axis: [0, 0, -1] },
  ],
  traits: { stock: 'count' },
  hardware: [{ material: 'spanngurt-25', quantity: 1, when: 'ballast >= 2' }],
};

/** Leg of a Bühnenelement, named by the deck height it gives. */
export const STARTER_DECK_LEG: PartDefinition = {
  id: id(2), revision: 1, name: 'Steckfuß', category: 'Podeste',
  description: 'Steckfuß 50 × 50 mm mit Gummifuß. Die Höhe nennt die Podesthöhe, die er mit einem 80 mm hohen Bühnenelement ergibt.',
  parameters: [
    { key: 'H', label: 'Podesthöhe', type: 'length', default: 600, scope: 'variant', values: LEG_HEIGHTS_MM },
  ],
  variants: LEG_HEIGHTS_MM.map(height => ({ key: String(height), label: `${height / 10} cm`, values: { H: height } })),
  derived: [
    { key: 'E', label: 'Podesthöhe', formula: 'H' },
    { key: 'aufbau', label: 'Aufbauhöhe Bühnenelement', formula: 80 },
    { key: 'gummi', label: 'Höhe Gummifuß', formula: 12 },
    { key: 'kopf', label: 'Oberkante Rohr', formula: 'E - aufbau' },
  ],
  bodies: [
    { kind: 'box', key: 'gummifuss', label: 'Gummifuß', material: 'gummifuss-50', size: [50, 'gummi', 50], at: [0, 'gummi / 2', 0] },
    { kind: 'beam', key: 'rohr', label: 'Rohr', material: 'steckfuss-rohr-50', from: [0, 'gummi', 0], to: [0, 'kopf', 0] },
  ],
  connectors: [
    { key: 'kopf', label: 'Kopf', kind: 'leg-socket', at: [0, 'kopf', 0], axis: [0, 1, 0] },
    { key: 'boden', label: 'Standfläche', kind: 'floor', at: [0, 0, 0], axis: [0, -1, 0] },
  ],
  traits: { stock: 'count' },
};

const DECK_LEG_REF: PartRef = { id: STARTER_DECK_LEG.id, revision: STARTER_DECK_LEG.revision };

/** Stage deck module on four legs. Catalog sizes only; BO/TO store a multi-module outline on the 0.5 m grid. */
export const STARTER_DECK: PartDefinition = {
  id: id(3), revision: 1, name: 'Bühnenelement', category: 'Podeste',
  description: 'Bühnenelement mit Aluminiumrahmen, Deckplatte und vier Steckfüßen.',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 2000, scope: 'variant', values: [1000, 2000] },
    { key: 'T', label: 'Tiefe', type: 'length', default: 1000, scope: 'variant', values: [500, 1000] },
    { key: 'BO', label: 'Breite Podest', type: 'count', default: 0, scope: 'placement', range: { min: 0, max: 20000 } },
    { key: 'TO', label: 'Tiefe Podest', type: 'count', default: 0, scope: 'placement', range: { min: 0, max: 20000 } },
    { key: 'H', label: 'Podesthöhe', type: 'length', default: 600, scope: 'placement', values: LEG_HEIGHTS_MM },
  ],
  // Geometry per size baked at DECK_GEOMETRY_BAKE_HEIGHT_MM; resolve shifts Y by (E − bake height).
  variants: [
    { key: '2x1', label: '2 × 1 m', values: { B: 2000, T: 1000 } },
    { key: '2x05', label: '2 × 0,5 m', values: { B: 2000, T: 500 } },
    { key: '1x1', label: '1 × 1 m', values: { B: 1000, T: 1000 } },
    { key: '1x05', label: '1 × 0,5 m', values: { B: 1000, T: 500 } },
  ],
  derived: [
    { key: 'W', label: 'Wirksame Breite', formula: 'if(BO > 0, BO, B)' },
    { key: 'D', label: 'Wirksame Tiefe', formula: 'if(TO > 0, TO, T)' },
    { key: 'E', label: 'Podesthöhe', formula: 'H' },
    { key: 'einzug', label: 'Fußachse ab Kante', formula: 33 },
    { key: 'staerke', label: 'Stärke Deckplatte', formula: 12 },
    { key: 'rahmenB', label: 'Rahmenbreite', formula: 40 },
    { key: 'rahmenH', label: 'Rahmenhöhe', formula: 68 },
    { key: 'rahmenY', label: 'Achse Rahmen', formula: 'E - staerke - rahmenH / 2' },
    { key: 'unten', label: 'Unterkante Rahmen', formula: 'E - staerke - rahmenH' },
    { key: 'fussX', label: 'Fußachse quer', formula: 'W / 2 - einzug' },
    { key: 'fussZ', label: 'Fußachse längs', formula: 'D / 2 - einzug' },
  ],
  bodies: [
    {
      kind: 'sheet', key: 'platte', label: 'Deckplatte', material: 'birch-12', plane: 'xz', at: [0, 'E', 0],
      outline: { shape: 'rect', x: '-W / 2', y: '-D / 2', width: 'W', height: 'D' },
    },
    {
      kind: 'beam', key: 'rahmen-lang', label: 'Rahmen längs', material: 'buehnenrahmen-40x68',
      from: ['-W / 2', 'rahmenY', '-(D - rahmenB) / 2'], to: ['W / 2', 'rahmenY', '-(D - rahmenB) / 2'],
      repeat: { count: 2, step: [0, 0, 'D - rahmenB'] },
    },
    {
      kind: 'beam', key: 'rahmen-quer', label: 'Rahmen quer', material: 'buehnenrahmen-40x68',
      from: ['-(W - rahmenB) / 2', 'rahmenY', '-D / 2 + rahmenB'], to: ['-(W - rahmenB) / 2', 'rahmenY', 'D / 2 - rahmenB'],
      repeat: { count: 2, step: ['W - rahmenB', 0, 0] },
    },
  ],
  children: [
    {
      key: 'fuss', label: 'Steckfuß', part: DECK_LEG_REF, values: { H: 'H' }, at: ['-fussX', 0, '-fussZ'],
      repeat: [{ count: 2, step: ['2 * fussX', 0, 0] }, { count: 2, step: [0, 0, '2 * fussZ'] }],
    },
  ],
  connectors: [
    { key: 'kante-vorn', label: 'Kante vorn', kind: 'deck-edge', at: ['-W / 2', 'E', '-D / 2'], axis: [1, 0, 0], length: 'W' },
    { key: 'kante-hinten', label: 'Kante hinten', kind: 'deck-edge', at: ['-W / 2', 'E', 'D / 2'], axis: [1, 0, 0], length: 'W' },
    { key: 'kante-links', label: 'Kante links', kind: 'deck-edge', at: ['-W / 2', 'E', '-D / 2'], axis: [0, 0, 1], length: 'D' },
    { key: 'kante-rechts', label: 'Kante rechts', kind: 'deck-edge', at: ['W / 2', 'E', '-D / 2'], axis: [0, 0, 1], length: 'D' },
    { key: 'fuss-vl', label: 'Fuß vorn links', kind: 'leg-socket', at: ['-fussX', 'unten', '-fussZ'], axis: [0, -1, 0] },
    { key: 'fuss-vr', label: 'Fuß vorn rechts', kind: 'leg-socket', at: ['fussX', 'unten', '-fussZ'], axis: [0, -1, 0] },
    { key: 'fuss-hl', label: 'Fuß hinten links', kind: 'leg-socket', at: ['-fussX', 'unten', 'fussZ'], axis: [0, -1, 0] },
    { key: 'fuss-hr', label: 'Fuß hinten rechts', kind: 'leg-socket', at: ['fussX', 'unten', 'fussZ'], axis: [0, -1, 0] },
  ],
  traits: {
    surface: { body: 'platte' },
    faces: [{ key: 'belag', label: 'Belag', body: 'platte', side: 'front' }],
    stock: 'item',
  },
};

bakePodesteGeometry(STARTER_DECK_LEG, STARTER_DECK);

/** White door leaf and scenery frame. The parent wall supplies opening size, hinge hand and state. */
export const STARTER_DOOR: PartDefinition = {
  id: id(6), revision: 1, name: 'Tür', category: 'Wände',
  description: 'Türblatt mit Zarge; der Zustand „offen“ schwenkt das Blatt bis 90°.',
  parameters: [
    { key: 'B', label: 'lichte Breite', type: 'length', default: 800, scope: 'placement', range: { min: 300, max: 2000 } },
    { key: 'H', label: 'lichte Höhe', type: 'length', default: 2000, scope: 'placement', range: { min: 300, max: 4000 } },
    { key: 'hinge', label: 'Anschlag', type: 'count', default: -1, scope: 'placement', values: [-1, 1] },
    { key: 'open', label: 'Öffnung', type: 'percent', default: 0, scope: 'state', range: { min: 0, max: 100, step: 1 } },
  ],
  derived: [
    { key: 'face', label: 'Zargenbreite', formula: 25 },
    { key: 'depth', label: 'Zargentiefe', formula: 50 },
    { key: 'leafD', label: 'Türblattstärke', formula: 40 },
    { key: 'angle', label: 'Öffnungswinkel', formula: 'open * 0.9' },
  ],
  bodies: [
    { kind: 'beam', key: 'zarge-unten', material: 'tuerrahmen-25x50', section: ['face', 'depth'], from: ['-B / 2 - face', '-face / 2', '-depth / 2'], to: ['B / 2 + face', '-face / 2', '-depth / 2'], roll: 90 },
    { kind: 'beam', key: 'zarge-oben', material: 'tuerrahmen-25x50', section: ['face', 'depth'], from: ['-B / 2 - face', 'H + face / 2', '-depth / 2'], to: ['B / 2 + face', 'H + face / 2', '-depth / 2'], roll: 90 },
    { kind: 'box', key: 'zarge-links', material: 'holz-koerper', size: ['face', 'H', 'depth'], at: ['-B / 2 - face / 2', 'H / 2', '-depth / 2'] },
    { kind: 'box', key: 'zarge-rechts', material: 'holz-koerper', size: ['face', 'H', 'depth'], at: ['B / 2 + face / 2', 'H / 2', '-depth / 2'] },
    {
      kind: 'box', key: 'blatt', label: 'Türblatt', material: 'stoff-koerper',
      size: ['B', 'H', 'leafD'], at: [0, 'H / 2', '-leafD / 2'],
      pivot: ['if(hinge < 0, -B / 2, B / 2)', 'H / 2', 0],
      rotation: [0, 'if(hinge < 0, angle, -angle)', 0],
    },
  ],
  connectors: [
    { key: 'band', label: 'Türband', kind: 'hinge-edge', at: ['if(hinge < 0, -B / 2, B / 2)', 0, 0], axis: [0, 1, 0], length: 'H' },
  ],
  traits: {
    faces: [{ key: 'blatt', label: 'Türblatt', body: 'blatt', side: 'front' }],
    stock: 'none',
  },
};

const DOOR_REF: PartRef = { id: STARTER_DOOR.id, revision: STARTER_DOOR.revision };

/**
 * Travelling-group flat (1200 × 2400): 4 mm birch face, 25 × 50 Nadelholz rim + mid rail
 * lying flat on the back (25 mm proud, 50 mm face), then 4 mm birch triangles on top of the
 * timber into the panel edges (four corners + both ends of the mid rail). Overall depth = 33 mm.
 */
export const STARTER_WALL: PartDefinition = {
  id: id(4), revision: 3, name: 'Wandelement', category: 'Wände',
  description: 'Wandelement 1200 × 2400 aus Birke 4 mm, Nadelholz 25 × 50 flach auf der Rückseite (Rand und Mittelriegel) und 150 × 150-Birke-Dreiecken auf dem Holz in die Kanten (Ecken und Mittelriegel). Varianten: Voll-, Tür-, Fenster-, Bogen- und Halbwand.',
  parameters: [
    // Rails span W − 2×railW; at B ≤ 100 the riegels collapse to 0 mm and validation fails.
    { key: 'B', label: 'Breite', type: 'length', default: 1200, scope: 'placement', range: { min: 200, max: 10000 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 2400, scope: 'placement', range: { min: 100, max: 10000 } },
    { key: 'D', label: 'Stärke', type: 'length', default: 33, scope: 'placement', range: { min: 1, max: 1000 } },
    { key: 'shape', label: 'Bauart', type: 'count', default: 0, scope: 'variant', values: [0, 1, 2, 3, 4, 5] },
    { key: 'tuerLeft', label: 'Tür links · Linke Kante', type: 'length', default: 200, scope: 'placement', range: { min: 0, max: 9000 } },
    { key: 'tuerSill', label: 'Tür links · Brüstung', type: 'length', default: 0, scope: 'placement', values: [0] },
    { key: 'tuerB', label: 'Tür links · Breite', type: 'length', default: 800, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'tuerH', label: 'Tür links · Höhe', type: 'length', default: 2000, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'tuer_hrechtsLeft', label: 'Tür rechts · Linke Kante', type: 'length', default: 200, scope: 'placement', range: { min: 0, max: 9000 } },
    { key: 'tuer_hrechtsSill', label: 'Tür rechts · Brüstung', type: 'length', default: 0, scope: 'placement', values: [0] },
    { key: 'tuer_hrechtsB', label: 'Tür rechts · Breite', type: 'length', default: 800, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'tuer_hrechtsH', label: 'Tür rechts · Höhe', type: 'length', default: 2000, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'fensterLeft', label: 'Fenster · Linke Kante', type: 'length', default: 200, scope: 'placement', range: { min: 0, max: 9000 } },
    { key: 'fensterSill', label: 'Fenster · Brüstung', type: 'length', default: 1, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'fensterB', label: 'Fenster · Breite', type: 'length', default: 800, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'fensterH', label: 'Fenster · Höhe', type: 'length', default: 2000, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'bogenLeft', label: 'Bogen · Linke Kante', type: 'length', default: 200, scope: 'placement', range: { min: 0, max: 9000 } },
    { key: 'bogenSill', label: 'Bogen · Brüstung', type: 'length', default: 1, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'bogenB', label: 'Bogen · Breite', type: 'length', default: 800, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'bogenH', label: 'Bogen · Höhe', type: 'length', default: 2000, scope: 'placement', range: { min: 1, max: 9000 } },
    { key: 'open', label: 'Türöffnung', type: 'percent', default: 0, scope: 'state', range: { min: 0, max: 100, step: 1 } },
  ],
  variants: [
    { key: 'plain', label: 'Glattwand', values: { shape: 0 } },
    { key: 'doorLeft', label: 'Tür · Scharnier links', values: { shape: 1 } },
    { key: 'doorRight', label: 'Tür · Scharnier rechts', values: { shape: 2 } },
    { key: 'window', label: 'Fensterwand', values: { shape: 3 } },
    { key: 'arch', label: 'Bogen', values: { shape: 4 } },
    { key: 'half', label: 'Halbe Wand', values: { shape: 5 } },
  ],
  derived: [
    { key: 'W', label: 'Wirksame Breite', formula: 'if(shape == 5, min(B, 600), B)' },
    { key: 'plateT', label: 'Plattenstärke', formula: 4 },
    /** Face of the flat 25 × 50 along the panel (rim width). */
    { key: 'railW', label: 'Rahmenbreite flach', formula: 50 },
    /** Proud depth of the flat 25 × 50. */
    { key: 'railD', label: 'Rahmentiefe flach', formula: 25 },
    { key: 'gusset', label: 'Eckdreieck Schenkel', formula: 150 },
    { key: 'gussetT', label: 'Eckdreieck Stärke', formula: 4 },
    { key: 'frontZ', label: 'Vorderkante', formula: '-D / 2' },
    { key: 'plateZ', label: 'Plattenmitte', formula: 'frontZ + plateT / 2' },
    { key: 'frameZ', label: 'Rahmenmitte', formula: 'frontZ + plateT + railD / 2' },
    { key: 'gussetZ', label: 'Dreieckmitte', formula: 'frontZ + plateT + railD + gussetT / 2' },
    { key: 'stileX', label: 'Stielachse', formula: 'W / 2 - railW / 2' },
    { key: 'railSpan', label: 'Riegel innen', formula: 'W - 2 * railW' },
  ],
  bodies: [
    {
      kind: 'sheet', key: 'platte', label: 'Birke 4 mm', material: 'birch-4', plane: 'xy', anchor: 'centre',
      at: [0, 0, 'plateZ'], thickness: 'plateT',
      outline: { shape: 'rect', x: '-W / 2', y: 0, width: 'W', height: 'H' },
      holes: [
        {
          shape: 'rect', key: 'tuer', when: 'shape == 1',
          x: '-W / 2 + max(0, min(tuerLeft, W - 1))', y: 'max(0, min(tuerSill, H - 1))',
          width: 'max(1, min(tuerB, W - max(0, min(tuerLeft, W - 1))))',
          height: 'max(1, min(tuerH, H - max(0, min(tuerSill, H - 1)) - 1))',
        },
        {
          shape: 'rect', key: 'tuer-rechts', when: 'shape == 2',
          x: '-W / 2 + max(0, min(tuer_hrechtsLeft, W - 1))', y: 'max(0, min(tuer_hrechtsSill, H - 1))',
          width: 'max(1, min(tuer_hrechtsB, W - max(0, min(tuer_hrechtsLeft, W - 1))))',
          height: 'max(1, min(tuer_hrechtsH, H - max(0, min(tuer_hrechtsSill, H - 1)) - 1))',
        },
        {
          shape: 'rect', key: 'fenster', when: 'shape == 3',
          x: '-W / 2 + max(1, min(fensterLeft, W - 2))', y: 'max(1, min(fensterSill, H - 2))',
          width: 'max(1, min(fensterB, W - max(1, min(fensterLeft, W - 2)) - 1))',
          height: 'max(1, min(fensterH, H - max(1, min(fensterSill, H - 2)) - 1))',
        },
        {
          shape: 'arch', key: 'bogen', when: 'shape == 4',
          x: '-W / 2 + max(1, min(bogenLeft, W - 2))', y: 'max(1, min(bogenSill, H - 2))',
          width: 'max(1, min(bogenB, W - max(1, min(bogenLeft, W - 2)) - 1, 2 * max(1, min(bogenH, H - max(1, min(bogenSill, H - 2)) - 1))))',
          height: 'max(1, min(bogenH, H - max(1, min(bogenSill, H - 2)) - 1))',
        },
      ],
    },
    {
      kind: 'beam', key: 'stiel-links', label: 'Stiel links', material: 'nadelholz-25x50',
      section: ['railW', 'railD'], from: ['-stileX', 0, 'frameZ'], to: ['-stileX', 'H', 'frameZ'],
    },
    {
      kind: 'beam', key: 'stiel-rechts', label: 'Stiel rechts', material: 'nadelholz-25x50',
      section: ['railW', 'railD'], from: ['stileX', 0, 'frameZ'], to: ['stileX', 'H', 'frameZ'],
    },
    {
      kind: 'beam', key: 'riegel-unten', label: 'Riegel unten', material: 'nadelholz-25x50',
      section: ['railW', 'railD'], roll: 90,
      from: ['-railSpan / 2', 'railW / 2', 'frameZ'], to: ['railSpan / 2', 'railW / 2', 'frameZ'],
    },
    {
      kind: 'beam', key: 'riegel-oben', label: 'Riegel oben', material: 'nadelholz-25x50',
      section: ['railW', 'railD'], roll: 90,
      from: ['-railSpan / 2', 'H - railW / 2', 'frameZ'], to: ['railSpan / 2', 'H - railW / 2', 'frameZ'],
    },
    {
      kind: 'beam', key: 'riegel-mitte', label: 'Mittelriegel', material: 'nadelholz-25x50',
      section: ['railW', 'railD'], roll: 90,
      from: ['-railSpan / 2', 'H / 2', 'frameZ'], to: ['railSpan / 2', 'H / 2', 'frameZ'],
    },
    // Triangles sit on the timber, flush into the panel edges (not inset to the inner rim).
    {
      kind: 'sheet', key: 'dreieck-ul', label: 'Eckdreieck unten links', material: 'birch-4',
      plane: 'xy', anchor: 'centre', at: [0, 0, 'gussetZ'], thickness: 'gussetT',
      outline: {
        shape: 'polygon',
        points: [['-W / 2', 0], ['-W / 2 + gusset', 0], ['-W / 2', 'gusset']],
      },
    },
    {
      kind: 'sheet', key: 'dreieck-ur', label: 'Eckdreieck unten rechts', material: 'birch-4',
      plane: 'xy', anchor: 'centre', at: [0, 0, 'gussetZ'], thickness: 'gussetT',
      outline: {
        shape: 'polygon',
        points: [['W / 2', 0], ['W / 2 - gusset', 0], ['W / 2', 'gusset']],
      },
    },
    {
      kind: 'sheet', key: 'dreieck-ol', label: 'Eckdreieck oben links', material: 'birch-4',
      plane: 'xy', anchor: 'centre', at: [0, 0, 'gussetZ'], thickness: 'gussetT',
      outline: {
        shape: 'polygon',
        points: [['-W / 2', 'H'], ['-W / 2 + gusset', 'H'], ['-W / 2', 'H - gusset']],
      },
    },
    {
      kind: 'sheet', key: 'dreieck-or', label: 'Eckdreieck oben rechts', material: 'birch-4',
      plane: 'xy', anchor: 'centre', at: [0, 0, 'gussetZ'], thickness: 'gussetT',
      outline: {
        shape: 'polygon',
        points: [['W / 2', 'H'], ['W / 2 - gusset', 'H'], ['W / 2', 'H - gusset']],
      },
    },
    {
      kind: 'sheet', key: 'dreieck-ml-oben', label: 'Mittelriegel links oben', material: 'birch-4',
      plane: 'xy', anchor: 'centre', at: [0, 0, 'gussetZ'], thickness: 'gussetT',
      outline: {
        shape: 'polygon',
        points: [['-W / 2', 'H / 2'], ['-W / 2 + gusset', 'H / 2'], ['-W / 2', 'H / 2 + gusset']],
      },
    },
    {
      kind: 'sheet', key: 'dreieck-ml-unten', label: 'Mittelriegel links unten', material: 'birch-4',
      plane: 'xy', anchor: 'centre', at: [0, 0, 'gussetZ'], thickness: 'gussetT',
      outline: {
        shape: 'polygon',
        points: [['-W / 2', 'H / 2'], ['-W / 2 + gusset', 'H / 2'], ['-W / 2', 'H / 2 - gusset']],
      },
    },
    {
      kind: 'sheet', key: 'dreieck-mr-oben', label: 'Mittelriegel rechts oben', material: 'birch-4',
      plane: 'xy', anchor: 'centre', at: [0, 0, 'gussetZ'], thickness: 'gussetT',
      outline: {
        shape: 'polygon',
        points: [['W / 2', 'H / 2'], ['W / 2 - gusset', 'H / 2'], ['W / 2', 'H / 2 + gusset']],
      },
    },
    {
      kind: 'sheet', key: 'dreieck-mr-unten', label: 'Mittelriegel rechts unten', material: 'birch-4',
      plane: 'xy', anchor: 'centre', at: [0, 0, 'gussetZ'], thickness: 'gussetT',
      outline: {
        shape: 'polygon',
        points: [['W / 2', 'H / 2'], ['W / 2 - gusset', 'H / 2'], ['W / 2', 'H / 2 - gusset']],
      },
    },
  ],
  children: [
    {
      key: 'tuer', label: 'Tür', part: DOOR_REF, when: 'if(shape == 1, 1, shape == 2)',
      values: {
        B: 'if(shape == 1, tuerB, tuer_hrechtsB)',
        H: 'if(shape == 1, tuerH, tuer_hrechtsH)',
        hinge: 'if(shape == 1, -1, 1)',
        open: 'open',
      },
      at: [
        '-W / 2 + if(shape == 1, tuerLeft + tuerB / 2, tuer_hrechtsLeft + tuer_hrechtsB / 2)',
        'if(shape == 1, tuerSill, tuer_hrechtsSill)',
        'frontZ',
      ],
    },
  ],
  connectors: [
    { key: 'links', label: 'Linke Kante', kind: 'hinge-edge', at: ['-W / 2', 0, 0], axis: [0, 1, 0], length: 'H' },
    { key: 'rechts', label: 'Rechte Kante', kind: 'hinge-edge', at: ['W / 2', 0, 0], axis: [0, 1, 0], length: 'H' },
    { key: 'stuetze', label: 'Rückseite', kind: 'brace-mount', at: [0, 0, 'D / 2'], axis: [0, 0, 1] },
    { key: 'stuetze-links', label: 'Stiel links', kind: 'brace-mount', at: ['-stileX', 0, 'D / 2'], axis: [0, 0, 1] },
    { key: 'stuetze-rechts', label: 'Stiel rechts', kind: 'brace-mount', at: ['stileX', 0, 'D / 2'], axis: [0, 0, 1] },
  ],
  traits: {
    faces: [
      { key: 'front', label: 'Vorderseite', body: 'platte', side: 'front' },
      { key: 'back', label: 'Rückseite', body: 'platte', side: 'back' },
      { key: 'edge', label: 'Kanten', body: 'platte', side: 'edge' },
    ],
    stock: 'item',
  },
};

/** Table with a free size: a top on four legs. */
export const STARTER_TABLE: PartDefinition = {
  id: id(5), revision: 1, name: 'Tisch', category: 'Möbel',
  description: 'Tisch mit Platte aus 28 mm Tischlerplatte auf vier Beinen aus Latte 40 × 40.',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 1200, scope: 'placement', range: { min: 600, max: 2400, step: 10 } },
    { key: 'T', label: 'Tiefe', type: 'length', default: 800, scope: 'placement', range: { min: 400, max: 1200, step: 10 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 750, scope: 'placement', range: { min: 500, max: 1100, step: 10 } },
  ],
  derived: [
    { key: 'staerke', label: 'Plattenstärke', formula: 28 },
    { key: 'beinX', label: 'Beinachse quer', formula: 'B / 2 - 60' },
    { key: 'beinZ', label: 'Beinachse längs', formula: 'T / 2 - 60' },
  ],
  bodies: [
    {
      kind: 'sheet', key: 'platte', label: 'Tischplatte', material: 'tischlerplatte-28', plane: 'xz', at: [0, 'H', 0],
      outline: { shape: 'rect', x: '-B / 2', y: '-T / 2', width: 'B', height: 'T' },
    },
    {
      kind: 'beam', key: 'bein', label: 'Bein', material: 'nadelholz-40x40',
      from: ['-beinX', 0, '-beinZ'], to: ['-beinX', 'H - staerke', '-beinZ'],
      repeat: [{ count: 2, step: ['2 * beinX', 0, 0] }, { count: 2, step: [0, 0, '2 * beinZ'] }],
    },
  ],
  traits: {
    faces: [{ key: 'platte', label: 'Tischplatte', body: 'platte', side: 'front' }],
    stock: 'none',
  },
};

function boxPart(serial: number, name: string, category: string, size: { width: number; depth: number; height: number }): PartDefinition {
  return {
    id: id(serial), revision: 1, name, category,
    parameters: [
      { key: 'B', label: 'Breite', type: 'length', default: size.width, scope: 'placement', range: { min: 50, max: 10000, step: 10 } },
      { key: 'T', label: 'Tiefe', type: 'length', default: size.depth, scope: 'placement', range: { min: 50, max: 10000, step: 10 } },
      { key: 'H', label: 'Höhe', type: 'length', default: size.height, scope: 'placement', range: { min: 50, max: 10000, step: 10 } },
    ],
    bodies: [{ kind: 'box', key: 'koerper', material: 'stoff-koerper', size: ['B', 'H', 'T'], at: [0, 'H / 2', 0] }],
    traits: { stock: 'none' },
  };
}

export const STARTER_CHAIR: PartDefinition = {
  id: id(7), revision: 1, name: 'Stuhl', category: 'Möbel',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 450, scope: 'placement', range: { min: 100, max: 2000, step: 10 } },
    { key: 'T', label: 'Tiefe', type: 'length', default: 450, scope: 'placement', range: { min: 100, max: 2000, step: 10 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 900, scope: 'placement', range: { min: 200, max: 3000, step: 10 } },
    { key: 'seated', label: 'Sitzfigur', type: 'toggle', default: 0, scope: 'state' },
  ],
  derived: [
    { key: 'seatH', formula: 'H * 0.48' },
    { key: 'seatT', formula: 'max(20, H * 0.06)' },
    { key: 'backT', formula: 'max(20, T * 0.08)' },
    { key: 'leg', formula: 'max(18, min(B, T) * 0.08)' },
  ],
  bodies: [
    { kind: 'box', key: 'sitz', material: 'holz-koerper', size: ['B * 0.92', 'seatT', 'T * 0.75'], at: [0, 'seatH', 0] },
    { kind: 'box', key: 'lehne', material: 'holz-koerper', size: ['B * 0.92', 'H - seatH', 'backT'], at: [0, 'seatH + (H - seatH) / 2', '-T * 0.32'] },
    {
      kind: 'box', key: 'bein', material: 'holz-koerper', size: ['leg', 'seatH', 'leg'],
      at: ['-B * 0.38', 'seatH / 2', '-T * 0.28'],
      repeat: [{ count: 2, step: ['B * 0.76', 0, 0] }, { count: 2, step: [0, 0, 'T * 0.56'] }],
    },
    { kind: 'box', key: 'figur-rumpf', material: 'stoff-koerper', when: 'seated', size: ['B * 0.35', 'H * 0.28', 'T * 0.28'], at: [0, 'seatH + seatT / 2 + H * 0.18', 'T * 0.02'] },
    {
      kind: 'box', key: 'figur-beine', material: 'stoff-koerper', when: 'seated',
      size: ['B * 0.32', 'H * 0.12', 'T * 0.35'], at: [0, 'seatH + seatT / 2 + H * 0.06', 'T * 0.14'],
      rotation: [22.9183, 0, 0],
    },
    { kind: 'box', key: 'figur-kopf', material: 'stoff-koerper', when: 'seated', size: ['min(B, T) * 0.24', 'min(B, T) * 0.24', 'min(B, T) * 0.24'], at: [0, 'seatH + seatT / 2 + H * 0.38', 'T * 0.02'] },
  ],
  traits: { stock: 'none', planSymbol: 'solids' },
};

/** Standing figure of boxes for scale on stage; total height defaults to 1790 mm. */
export const STARTER_PERSON: PartDefinition = {
  id: id(8), revision: 1, name: 'Person', category: 'Darsteller',
  description: 'Stehende Figur aus Quaderkörpern für Größenvergleiche auf der Bühne.',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 500, scope: 'placement', range: { min: 50, max: 10000, step: 10 } },
    { key: 'T', label: 'Tiefe', type: 'length', default: 400, scope: 'placement', range: { min: 50, max: 10000, step: 10 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 1790, scope: 'placement', range: { min: 50, max: 10000, step: 10 } },
  ],
  derived: [
    { key: 'legH', formula: 'H * 0.48' },
    { key: 'torsoH', formula: 'H * 0.4' },
    { key: 'head', formula: 'H * 0.12' },
    { key: 'armW', formula: 'B * 0.12' },
  ],
  bodies: [
    {
      kind: 'box', key: 'bein', material: 'stoff-koerper',
      size: ['B * 0.18', 'legH', 'T * 0.35'],
      at: ['-B * 0.14', 'legH / 2', 0],
      repeat: { count: 2, step: ['B * 0.28', 0, 0] },
    },
    {
      kind: 'box', key: 'rumpf', material: 'stoff-koerper',
      size: ['B * 0.42', 'torsoH', 'T * 0.4'],
      at: [0, 'legH + torsoH / 2', 0],
    },
    {
      kind: 'box', key: 'arm', material: 'stoff-koerper',
      size: ['armW', 'torsoH * 0.9', 'T * 0.22'],
      at: ['-(B * 0.42 / 2 + armW / 2)', 'legH + torsoH * 0.45', 0],
      repeat: { count: 2, step: ['B * 0.42 + armW', 0, 0] },
    },
    {
      kind: 'box', key: 'kopf', material: 'stoff-koerper',
      size: ['head', 'head', 'head'],
      at: [0, 'legH + torsoH + head / 2', 0],
    },
  ],
  traits: { stock: 'none', planSymbol: 'solids' },
};

export const STARTER_SPEAKER = boxPart(9, 'Lautsprecher', 'Technik', { width: 400, depth: 350, height: 600 });
export const STARTER_BOX = boxPart(10, 'Kiste', 'Requisite', { width: 600, depth: 600, height: 600 });

/** Straight stair from its lower support to height H. */
export const STARTER_STAIR: PartDefinition = {
  id: id(11), revision: 2, name: 'Treppe', category: 'Podeste',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 1200, scope: 'placement', range: { min: 200, max: 5000 } },
    { key: 'T', label: 'Lauflänge', type: 'length', default: 2000, scope: 'placement', range: { min: 200, max: 10000 } },
    { key: 'H', label: 'Steighöhe', type: 'length', default: 400, scope: 'placement', range: { min: 1, max: 5000 } },
    { key: 'R', label: 'bevorzugte Stufenhöhe', type: 'length', default: 160, scope: 'placement', range: { min: 50, max: 500 } },
  ],
  derived: [
    { key: 'n', label: 'Stufen', formula: 'max(1, round(H / R))' },
    { key: 'stepH', formula: 'H / n' },
    { key: 'stepT', formula: 'T / n' },
  ],
  bodies: [{
    kind: 'box', key: 'stufe', material: 'holz-koerper',
    size: ['B', 'stepH', 'stepT'], at: [0, 'stepH / 2', '-T / 2 + stepT / 2'],
    repeat: { count: 'n', step: [0, 'stepH', 'stepT'] },
  }],
  connectors: [
    { key: 'unten', label: 'Unterer Anschluss', kind: 'deck-edge', at: ['-B / 2', 0, '-T / 2'], axis: [1, 0, 0], length: 'B' },
    { key: 'oben', label: 'Oberer Anschluss', kind: 'deck-edge', at: ['-B / 2', 'H', 'T / 2'], axis: [1, 0, 0], length: 'B' },
  ],
  traits: {
    faces: [
      { key: 'top', label: 'Trittflächen', body: 'stufe', side: 'top' },
      { key: 'sides', label: 'Seiten & Setzstufen', body: 'stufe', side: 'all' },
    ],
    stock: 'none',
    planSymbol: 'stair',
  },
};

export const STARTER_FLOATING_PLATFORM: PartDefinition = {
  id: id(12), revision: 1, name: 'Schwebendes Podest', category: 'Podeste',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 2000, scope: 'placement', range: { min: 100, max: 20000 } },
    { key: 'T', label: 'Tiefe', type: 'length', default: 1000, scope: 'placement', range: { min: 100, max: 20000 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 400, scope: 'placement', range: { min: 40, max: 5000 } },
  ],
  bodies: [{ kind: 'box', key: 'platte', material: 'holz-koerper', size: ['B', 40, 'T'], at: [0, 'H - 20', 0] }],
  connectors: [
    { key: 'kante-vorn', kind: 'deck-edge', at: ['-B / 2', 'H', '-T / 2'], axis: [1, 0, 0], length: 'B' },
  ],
  traits: {
    surface: { body: 'platte' },
    faces: [{ key: 'top', label: 'Belag', body: 'platte', side: 'top' }, { key: 'sides', label: 'Seiten', body: 'platte', side: 'all' }],
    stock: 'none',
  },
};

export const STARTER_SOLID_PLATFORM: PartDefinition = {
  id: id(13), revision: 1, name: 'Massives Podest', category: 'Podeste',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 2000, scope: 'placement', range: { min: 100, max: 20000 } },
    { key: 'T', label: 'Tiefe', type: 'length', default: 1000, scope: 'placement', range: { min: 100, max: 20000 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 400, scope: 'placement', range: { min: 1, max: 5000 } },
  ],
  bodies: [{ kind: 'box', key: 'block', material: 'holz-koerper', size: ['B', 'H', 'T'], at: [0, 'H / 2', 0] }],
  connectors: [
    { key: 'kante-vorn', kind: 'deck-edge', at: ['-B / 2', 'H', '-T / 2'], axis: [1, 0, 0], length: 'B' },
  ],
  traits: {
    surface: { body: 'block' },
    faces: [{ key: 'top', label: 'Belag', body: 'block', side: 'top' }, { key: 'sides', label: 'Seiten', body: 'block', side: 'all' }],
    stock: 'none',
  },
};

/** Painted cloth stretched in a frame of aluminium tube: proof of round profiles and cloth. */
export const STARTER_PIPE_CLOTH_FLAT: PartDefinition = {
  id: id(14), revision: 1, name: 'Rohrrahmen mit Stoff', category: 'Wände',
  description: 'Rahmen aus Aluminiumrohr 30 × 2 mm mit bemaltem Bühnennessel; der Zuschnitt des Stoffs enthält den Saum.',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 2000, scope: 'placement', range: { min: 400, max: 6000, step: 10 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 2400, scope: 'placement', range: { min: 400, max: 6000, step: 10 } },
  ],
  derived: [
    { key: 'r', label: 'Rohrdurchmesser', formula: 30 },
    { key: 'achseX', label: 'Achse Stiel', formula: 'B / 2 - r / 2' },
  ],
  bodies: [
    {
      kind: 'beam', key: 'stiel', label: 'Stiel', material: 'alurohr-30', from: ['-achseX', 0, 0], to: ['-achseX', 'H', 0],
      repeat: { count: 2, step: ['2 * achseX', 0, 0] },
    },
    {
      kind: 'beam', key: 'riegel', label: 'Riegel', material: 'alurohr-30', from: ['-achseX + r / 2', 'r / 2', 0], to: ['achseX - r / 2', 'r / 2', 0],
      repeat: { count: 2, step: [0, 'H - r', 0] },
    },
    {
      kind: 'sheet', key: 'stoff', label: 'Stoff', material: 'nessel-bemalt', plane: 'xy', anchor: 'back', at: [0, 0, '-r / 2'],
      outline: { shape: 'rect', x: '-B / 2', y: 0, width: 'B', height: 'H' },
    },
  ],
  connectors: [
    { key: 'links', label: 'Linke Kante', kind: 'hinge-edge', at: ['-B / 2', 0, 0], axis: [0, 1, 0], length: 'H' },
    { key: 'rechts', label: 'Rechte Kante', kind: 'hinge-edge', at: ['B / 2', 0, 0], axis: [0, 1, 0], length: 'H' },
    { key: 'stuetze', label: 'Rückseite', kind: 'brace-mount', at: [0, 0, 'r / 2'], axis: [0, 0, 1] },
  ],
  traits: {
    faces: [{ key: 'bild', label: 'Bemalung', body: 'stoff', side: 'front' }],
    stock: 'item',
  },
};

/**
 * Same drawn ballast as STARTER_BRACE, kept as a separate library entry so older scenes that
 * placed this part still resolve. Placed braces and the Bühnenbild ballast count use STARTER_BRACE.
 */
export const STARTER_BRACE_BALLAST: PartDefinition = {
  id: id(15), revision: 1, name: 'Stützdreieck mit Beschwerung', category: 'Stützen',
  description: 'Stützdreieck aus Latte 40 × 40, die Betonplatten liegen sichtbar auf der Bodenschwelle; ab zwei Platten hält sie ein Spanngurt.',
  parameters: STARTER_BRACE.parameters,
  variants: STARTER_BRACE.variants,
  derived: STARTER_BRACE.derived,
  bodies: STARTER_BRACE.bodies,
  connectors: STARTER_BRACE.connectors,
  traits: STARTER_BRACE.traits,
  hardware: STARTER_BRACE.hardware,
};

/** Generic sliding window: outer frame plus a sliding sash driven by the state parameter `open`. */
export const STARTER_SLIDING_WINDOW: PartDefinition = {
  id: id(16), revision: 1, name: 'Schiebefenster', category: 'Wände',
  description: 'Fensterrahmen mit Schiebeflügel; der Zustand „Öffnung“ schiebt den Flügel stufenlos zur Seite.',
  parameters: [
    { key: 'B', label: 'Breite', type: 'length', default: 1200, scope: 'placement', range: { min: 500, max: 3000, step: 10 } },
    { key: 'H', label: 'Höhe', type: 'length', default: 1000, scope: 'placement', range: { min: 400, max: 2400, step: 10 } },
    { key: 'open', label: 'Öffnung', type: 'percent', default: 0, scope: 'state', range: { min: 0, max: 100, step: 1 } },
  ],
  derived: [
    { key: 'frame', label: 'Rahmenbreite', formula: 40 },
    { key: 'depth', label: 'Rahmentiefe', formula: 60 },
    { key: 'sashB', label: 'Flügelbreite', formula: '(B - 2 * frame) / 2' },
    { key: 'sashH', label: 'Flügelhöhe', formula: 'H - 2 * frame' },
    { key: 'slideX', label: 'Schiebeweg', formula: 'open / 100 * sashB' },
  ],
  bodies: [
    { kind: 'beam', key: 'rahmen-unten', material: 'tuerrahmen-25x50', section: ['frame', 'depth'], from: ['-B / 2', 'frame / 2', 0], to: ['B / 2', 'frame / 2', 0] },
    { kind: 'beam', key: 'rahmen-oben', material: 'tuerrahmen-25x50', section: ['frame', 'depth'], from: ['-B / 2', 'H - frame / 2', 0], to: ['B / 2', 'H - frame / 2', 0] },
    { kind: 'beam', key: 'rahmen-links', material: 'tuerrahmen-25x50', section: ['frame', 'depth'], from: ['-B / 2 + frame / 2', 'frame', 0], to: ['-B / 2 + frame / 2', 'H - frame', 0] },
    { kind: 'beam', key: 'rahmen-rechts', material: 'tuerrahmen-25x50', section: ['frame', 'depth'], from: ['B / 2 - frame / 2', 'frame', 0], to: ['B / 2 - frame / 2', 'H - frame', 0] },
    {
      kind: 'box', key: 'fluegel', label: 'Schiebeflügel', material: 'stoff-koerper',
      size: ['sashB', 'sashH', 24],
      at: ['-B / 2 + frame + sashB / 2 + slideX', 'H / 2', 0],
    },
  ],
  traits: {
    stock: 'none',
    faces: [{ key: 'fluegel', label: 'Schiebeflügel', body: 'fluegel', side: 'front' }],
  },
};

/**
 * Theatre loose-pin hinge per DIN 56923 (Würth Kulissenscharnier mit Axialspiel, Art.-Nr. 0688 400 000..009).
 * Default connection hardware between stage elements and usable standalone or as a child part anywhere.
 */
export const STARTER_SCENERY_HINGE: PartDefinition = {
  id: id(17),
  revision: 1,
  name: 'Kulissenscharnier DIN 56923',
  category: 'Technik',
  description: 'Aushängbares Kulissenscharnier mit Axialspiel und Ringstift nach DIN 56923 (Stahl blank, 3 mm, Rolle Ø 9 mm, Stift Ø 6 mm). Standard-Verbinder für Bühnenelemente.',
  parameters: [
    { key: 'A', label: 'Länge A (mm)', type: 'length', default: 70, scope: 'variant', range: { min: 40, max: 140, step: 5 } },
    { key: 'B', label: 'Gesamtbreite B (mm)', type: 'length', default: 55, scope: 'variant', range: { min: 40, max: 120, step: 5 } },
    { key: 'spiel', label: 'Axialspiel (mm)', type: 'length', default: 2, scope: 'variant', values: [2, 10] },
    { key: 'open', label: 'Winkel (°)', type: 'angle', default: 0, scope: 'state', range: { min: -180, max: 180, step: 5 } },
  ],
  variants: [
    { key: '70x55-2', label: '70 × 55 mm · 2 mm Spiel (Würth 0688 400 000)', values: { A: 70, B: 55, spiel: 2 } },
    { key: '60x90-2', label: '60 × 90 mm · 2 mm Spiel (Würth 0688 400 004)', values: { A: 60, B: 90, spiel: 2 } },
    { key: '70x55-10', label: '70 × 55 mm · 10 mm Spiel (Würth 0688 400 007)', values: { A: 70, B: 55, spiel: 10 } },
    { key: '60x90-10', label: '60 × 90 mm · 10 mm Spiel (Würth 0688 400 009)', values: { A: 60, B: 90, spiel: 10 } },
  ],
  derived: [
    { key: 'blatt', formula: '(B - 9) / 2' },
  ],
  bodies: [
    // Fixed left leaf (3 mm steel plate).
    {
      kind: 'box', key: 'fluegel-links', label: 'Flügel links', material: 'kulissenscharnier-din56923',
      displayOnly: true,
      size: ['blatt', 'A', 3],
      at: ['-4.5 - blatt / 2', 'A / 2', 0],
    },
    // Swinging right leaf about the knuckle pin axis (x = 0, z = 0).
    {
      kind: 'box', key: 'fluegel-rechts', label: 'Flügel rechts', material: 'kulissenscharnier-din56923',
      displayOnly: true,
      size: ['blatt', 'A', 3],
      at: ['4.5 + blatt / 2', 'A / 2', 0],
      pivot: [0, 'A / 2', 0],
      rotation: [0, 'open', 0],
    },
    // Rolled knuckle (Ø 9 mm).
    {
      kind: 'box', key: 'rolle', label: 'Rolle Ø 9 mm', material: 'kulissenscharnier-din56923',
      displayOnly: true,
      size: [9, 'A', 9],
      at: [0, 'A / 2', 0],
    },
    // Removable loose ring pin (Ø 6 mm, protruding at top with ring grip).
    {
      kind: 'box', key: 'ringstift', label: 'Ringstift Ø 6 mm', material: 'kulissenscharnier-din56923',
      displayOnly: true,
      size: [6, 'A + 18', 6],
      at: [0, 'A / 2 + 7', 0],
    },
    {
      kind: 'box', key: 'ring', label: 'Aushebering', material: 'kulissenscharnier-din56923',
      displayOnly: true,
      size: [14, 14, 4],
      at: [0, 'A + 18', 0],
    },
  ],
  connectors: [
    { key: 'fluegel-a', label: 'Flügel A', kind: 'hinge-edge', at: ['-B / 2', 0, 0], axis: [0, 1, 0], length: 'A' },
    { key: 'fluegel-b', label: 'Flügel B', kind: 'hinge-edge', at: ['B / 2', 0, 0], axis: [0, 1, 0], length: 'A' },
  ],
  hardware: [
    { material: 'kulissenscharnier-din56923', quantity: 1 },
  ],
  traits: { stock: 'count' },
};

const POSE_CODE: Record<MannequinPose, number> = { standing: 0, sitting: 1, walking: 2 };
const POSE_LABEL: Record<MannequinPose, string> = { standing: 'Stehend', sitting: 'Sitzend', walking: 'Gehend' };

function mannequinPart(
  serial: number,
  name: string,
  description: string,
  kind: MannequinFigureKind,
  defaultHeightMm: number,
  heightsMm: readonly number[],
  entries: readonly { pose: MannequinPose; heightMm: number }[],
): PartDefinition {
  const variants = entries.map(({ pose, heightMm }) => ({
    key: `${pose}-${Math.round(heightMm / 10)}`,
    label: `${POSE_LABEL[pose]} · ${Math.round(heightMm / 10)} cm`,
    values: { pose: POSE_CODE[pose], H: heightMm },
    geometry: buildMannequinGeometry({ kind, pose, heightMm }),
  }));
  return {
    id: id(serial),
    revision: 1,
    name,
    category: 'Darsteller',
    description,
    parameters: [
      {
        key: 'pose', label: 'Haltung', type: 'count', default: 0, scope: 'variant',
        values: [0, 1, 2], valueLabels: ['Stehend', 'Sitzend', 'Gehend'],
      },
      {
        key: 'H', label: 'Körpergröße', type: 'length', default: defaultHeightMm, scope: 'variant',
        values: [...heightsMm],
      },
    ],
    variants,
    bodies: [],
    geometry: variants[0]!.geometry,
    traits: { stock: 'none', planSymbol: 'footprint' },
  };
}

/** Sculpted low-poly architectural male mannequin in standing, sitting and walking poses. */
export const STARTER_MANNEQUIN_MALE: PartDefinition = mannequinPart(
  18,
  'Figur Mann',
  'Architektur-Gliederpuppe (männlich) im Low-Poly-Design für schnelle Stellproben und Sichtlinien — stehend, sitzend und gehend in drei Körpergrößen.',
  'male',
  1800,
  [1650, 1800, 1950],
  [
    { pose: 'standing', heightMm: 1800 },
    { pose: 'standing', heightMm: 1650 },
    { pose: 'standing', heightMm: 1950 },
    { pose: 'sitting', heightMm: 1800 },
    { pose: 'walking', heightMm: 1800 },
    { pose: 'walking', heightMm: 1950 },
  ],
);

/** Sculpted low-poly architectural female mannequin in standing, sitting and walking poses. */
export const STARTER_MANNEQUIN_FEMALE: PartDefinition = mannequinPart(
  19,
  'Figur Frau',
  'Architektur-Gliederpuppe (weiblich) im Low-Poly-Design für schnelle Stellproben und Sichtlinien — stehend, sitzend und gehend in drei Körpergrößen.',
  'female',
  1680,
  [1550, 1680, 1800],
  [
    { pose: 'standing', heightMm: 1680 },
    { pose: 'standing', heightMm: 1550 },
    { pose: 'standing', heightMm: 1800 },
    { pose: 'sitting', heightMm: 1680 },
    { pose: 'walking', heightMm: 1680 },
    { pose: 'walking', heightMm: 1550 },
  ],
);

/** Sculpted low-poly architectural child / youth mannequin in standing, sitting and walking poses. */
export const STARTER_MANNEQUIN_CHILD: PartDefinition = mannequinPart(
  20,
  'Figur Kind',
  'Architektur-Gliederpuppe (Kind / Jugend) im Low-Poly-Design für Größenvergleiche und Sichtlinien — stehend, sitzend und gehend.',
  'child',
  1200,
  [1200, 1450],
  [
    { pose: 'standing', heightMm: 1200 },
    { pose: 'standing', heightMm: 1450 },
    { pose: 'sitting', heightMm: 1200 },
    { pose: 'walking', heightMm: 1200 },
  ],
);

/** Stacking bent-plywood audience chair (Reihenstuhl) with navy upholstery and chrome tubular frame. */
export const STARTER_AUDIENCE_CHAIR: PartDefinition = (() => {
  const empty = buildAudienceChairGeometry('none');
  const withMale = buildAudienceChairGeometry('male');
  const withFemale = buildAudienceChairGeometry('female');
  return {
    id: id(21),
    revision: 1,
    name: 'Publikumsstuhl',
    category: 'Möbel',
    description: 'Stapelbarer Publikumsstuhl aus naturbelassenem Buche-Formholz mit dunkelblauem Sitz- und Rückenpolster sowie Chromrohrgestell — leer oder mit sitzender Figur.',
    parameters: [
      {
        key: 'seated', label: 'Besetzung', type: 'count', default: 0, scope: 'variant',
        values: [0, 1, 2], valueLabels: ['Ohne Person', 'Zuschauer (Mann)', 'Zuschauerin (Frau)'],
      },
    ],
    variants: [
      { key: 'leer', label: 'Ohne Person', values: { seated: 0 }, geometry: empty },
      { key: 'besetzt-mann', label: 'Mit Zuschauer (Mann)', values: { seated: 1 }, geometry: withMale },
      { key: 'besetzt-frau', label: 'Mit Zuschauerin (Frau)', values: { seated: 2 }, geometry: withFemale },
    ],
    bodies: [],
    geometry: empty,
    traits: { stock: 'none', planSymbol: 'footprint' },
  };
})();

export const STARTER_PARTS: PartDefinition[] = [
  STARTER_BRACE, STARTER_DECK_LEG, STARTER_DECK, STARTER_WALL, STARTER_TABLE, STARTER_DOOR,
  STARTER_CHAIR, STARTER_PERSON, STARTER_SPEAKER, STARTER_BOX, STARTER_STAIR,
  STARTER_FLOATING_PLATFORM, STARTER_SOLID_PLATFORM, STARTER_PIPE_CLOTH_FLAT, STARTER_BRACE_BALLAST,
  STARTER_SLIDING_WINDOW, STARTER_SCENERY_HINGE,
  STARTER_MANNEQUIN_MALE, STARTER_MANNEQUIN_FEMALE, STARTER_MANNEQUIN_CHILD, STARTER_AUDIENCE_CHAIR,
];

export const STARTER_PART_IDS = {
  brace: STARTER_BRACE.id,
  deckLeg: STARTER_DECK_LEG.id,
  deck: STARTER_DECK.id,
  wall: STARTER_WALL.id,
  table: STARTER_TABLE.id,
  door: STARTER_DOOR.id,
  chair: STARTER_CHAIR.id,
  person: STARTER_PERSON.id,
  speaker: STARTER_SPEAKER.id,
  box: STARTER_BOX.id,
  stair: STARTER_STAIR.id,
  floatingPlatform: STARTER_FLOATING_PLATFORM.id,
  solidPlatform: STARTER_SOLID_PLATFORM.id,
  pipeClothFlat: STARTER_PIPE_CLOTH_FLAT.id,
  braceBallast: STARTER_BRACE_BALLAST.id,
  slidingWindow: STARTER_SLIDING_WINDOW.id,
  sceneryHinge: STARTER_SCENERY_HINGE.id,
  mannequinMale: STARTER_MANNEQUIN_MALE.id,
  mannequinFemale: STARTER_MANNEQUIN_FEMALE.id,
  mannequinChild: STARTER_MANNEQUIN_CHILD.id,
  audienceChair: STARTER_AUDIENCE_CHAIR.id,
} as const;
