import type { PartMaterial } from '../definition.js';
import type { SurfaceFinish } from '../../surfaces.js';

const libraryFinish = (id: string, rotationDeg?: 0 | 90 | 180 | 270): SurfaceFinish =>
  rotationDeg !== undefined ? { kind: 'library', ref: `library:${id}`, rotationDeg } : { kind: 'library', ref: `library:${id}` };

/**
 * Rough stock materials for weightKg. Keys prefer plain English stock families
 * (birch / nadelholz / concrete); weights are typical catalogue averages, not measured stock.
 * Physical stock carries a default library finish; colour-coded diagram materials stay flat.
 */
export const STARTER_MATERIALS: PartMaterial[] = [
  {
    kind: 'profile', key: 'nadelholz-40x40', name: 'Nadelholz 40 × 40 mm',
    section: { width: 40, height: 40 }, weightKgPerM: 0.75, color: '#d9c6a1',
    finish: libraryFinish('wood-woodfine22'),
  },
  {
    kind: 'profile', key: 'nadelholz-25x50', name: 'Nadelholz 25 × 50 mm',
    section: { width: 25, height: 50 }, weightKgPerM: 0.45, color: '#d9c6a1',
    finish: libraryFinish('wood-woodfine22'),
  },
  {
    kind: 'profile', key: 'steckfuss-rohr-50', name: 'Steckfuß-Rohr 50 × 50 mm (Aluminium)',
    section: { width: 50, height: 50 }, weightKgPerM: 1.5, color: '#b8bcc0',
    finish: libraryFinish('metal-steel'),
  },
  {
    kind: 'profile', key: 'buehnenrahmen-40x68', name: 'Bühnenrahmen-Profil 40 × 68 mm (Aluminium)',
    section: { width: 40, height: 68 }, weightKgPerM: 1.6, color: '#b8bcc0',
    finish: libraryFinish('metal-steel'),
  },
  {
    kind: 'sheet', key: 'birch-4', name: 'Birke 4 mm (Sperrholz)',
    thickness: 4, weightKgPerM2: 2.7, color: '#c9a877',
    finish: libraryFinish('wood-woodfine2', 90),
  },
  {
    kind: 'sheet', key: 'birch-12', name: 'Birke 12 mm (Sperrholz)',
    thickness: 12, weightKgPerM2: 8, color: '#c9a877',
    finish: libraryFinish('wood-woodfine2', 90),
  },
  {
    kind: 'sheet', key: 'tischlerplatte-28', name: 'Tischlerplatte 28 mm',
    thickness: 28, weightKgPerM2: 12.5, color: '#315d49',
  },
  {
    kind: 'sheet', key: 'tuerblatt-40', name: 'Türblatt 40 mm',
    thickness: 40, weightKgPerM2: 10, color: '#f7f7f4',
    finish: libraryFinish('laminate-white-gloss'),
  },
  {
    kind: 'profile', key: 'tuerrahmen-25x50', name: 'Türzarge 25 × 50 mm',
    section: { width: 25, height: 50 }, weightKgPerM: 0.7, color: '#e8e2d6',
    finish: libraryFinish('wood-woodfine2'),
  },
  {
    kind: 'hardware', key: 'aluminium-koerper', name: 'Aluminiumkörper',
    weightKgPerPiece: 0, color: '#c4c8cd',
    finish: libraryFinish('metal-steel'),
  },
  {
    kind: 'hardware', key: 'phenol-koerper', name: 'Phenolharz-Körper',
    weightKgPerPiece: 0, color: '#4a3426',
  },
  {
    kind: 'hardware', key: 'holz-koerper', name: 'Holzkörper',
    weightKgPerPiece: 0, color: '#9a7959',
    finish: libraryFinish('wood-finewood27'),
  },
  {
    kind: 'hardware', key: 'stoff-koerper', name: 'Darstellungskörper',
    weightKgPerPiece: 0, color: '#8fa07a',
  },
  { kind: 'hardware', key: 'gummifuss-50', name: 'Gummifuß 50 × 50 mm', weightKgPerPiece: 0.05, color: '#1a1a1a' },
  {
    kind: 'hardware', key: 'concrete-400', name: 'Beton Gehwegplatte 400 × 400 × 50 mm',
    weightKgPerPiece: 18, color: '#9a9a94',
    finish: libraryFinish('concrete-raw'),
  },
  { kind: 'hardware', key: 'spanngurt-25', name: 'Spanngurt 25 mm', weightKgPerPiece: 0.3, color: '#c0392b' },
  {
    kind: 'hardware', key: 'kulissenscharnier-din56923',
    name: 'Kulissenscharnier DIN 56923 (aushängbar, Stahl)',
    weightKgPerPiece: 0.12, color: '#8a9096',
    finish: libraryFinish('metal-steel'),
  },
  {
    kind: 'profile', key: 'alurohr-30', name: 'Aluminiumrohr 30 × 2 mm',
    section: { width: 30, height: 30, shape: 'tube', wall: 2 }, weightKgPerM: 0.48, color: '#c4c8cd',
    finish: libraryFinish('metal-steel'),
  },
  {
    kind: 'fabric', key: 'nessel-bemalt', name: 'Bühnennessel, bemalt (B1)',
    weightKgPerM2: 0.32, hemMm: 50, finishFit: 'face', color: '#e8dfc9',
    finish: libraryFinish('fabric-linen'),
  },
  {
    kind: 'hardware', key: 'figur-koerper', name: 'Gliederpuppe · Körper',
    weightKgPerPiece: 0, color: '#d8c5a8',
  },
  {
    kind: 'hardware', key: 'figur-gelenk', name: 'Gliederpuppe · Gelenk',
    weightKgPerPiece: 0, color: '#9e8364',
  },
  {
    kind: 'hardware', key: 'figur-akzent-m', name: 'Gliederpuppe · Akzent männlich',
    weightKgPerPiece: 0, color: '#6c8396',
  },
  {
    kind: 'hardware', key: 'figur-akzent-w', name: 'Gliederpuppe · Akzent weiblich',
    weightKgPerPiece: 0, color: '#b57b6c',
  },
  {
    kind: 'hardware', key: 'figur-akzent-k', name: 'Gliederpuppe · Akzent Kind',
    weightKgPerPiece: 0, color: '#7fa089',
  },
  {
    kind: 'hardware', key: 'buche-formholz', name: 'Buche Formholz (natur)',
    weightKgPerPiece: 0, color: '#d7b07a',
    finish: libraryFinish('wood-woodfine1'),
  },
  {
    kind: 'hardware', key: 'polster-dunkelblau', name: 'Stuhlpolster (dunkelblau)',
    weightKgPerPiece: 0, color: '#1d2d44',
  },
  {
    kind: 'hardware', key: 'chrom-gestell', name: 'Stuhlgestell (Chromrohr)',
    weightKgPerPiece: 0, color: '#c8cdd2',
    finish: libraryFinish('metal-chrome'),
  },
];

/**
 * Upgrades unedited starter materials when a default finish orientation improves (for example
 * vertical birch plywood grain on `birch-4` / `birch-12`). Leaves user-edited finishes untouched.
 */
export function upgradeStarterMaterial(existing: PartMaterial): PartMaterial | null {
  const starter = STARTER_MATERIALS.find(item => item.key === existing.key);
  if (!starter?.finish || starter.finish.kind !== 'library' || starter.finish.rotationDeg === undefined) return null;
  if (
    existing.finish?.kind === 'library'
    && existing.finish.ref === starter.finish.ref
    && existing.finish.rotationDeg === undefined
    && existing.finish.scaleMm === undefined
  ) {
    return { ...existing, finish: starter.finish };
  }
  return null;
}
