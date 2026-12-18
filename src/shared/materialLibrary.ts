import { libraryAssetUrl } from './assetHosts.js';
import { MATERIAL_LIBRARY_DATA } from './materialLibrary.data.js';
import { POLYHAVEN_MATERIAL_LIBRARY as POLYHAVEN_MATERIAL_LIBRARY_DATA } from './publicPbrCatalog.js';

export const LIBRARY_REF_PREFIX = 'library:';

export type LibraryTextureSlot = 'albedo' | 'normal' | 'roughness' | 'metalness' | 'ao';

export type LibraryMaterialSource = 'pascal' | 'polyhaven';

/** One finish of the material library. Paths are relative to the Pascal host, or absolute https URLs on an allowlisted public PBR host. */
export type LibraryMaterial = {
  id: string;
  label: string;
  category: string;
  surfaces?: readonly string[];
  description?: string;
  /** Flat colour that stands in for the finish in pickers and while its textures load. */
  previewColor: string;
  thumbnail?: string;
  /** Base colour factor; multiplies the albedo texture when there is one. */
  color: string;
  roughness: number;
  metalness: number;
  /** Present on see-through finishes only. */
  opacity?: number;
  /**
   * Texture repeats per metre of face. Geometry is millimetres, so a 2000 mm face with
   * `repeat` 1 tiles twice. Public PBR finishes also store `tileWidthMm` / `tileHeightMm`.
   */
  repeat: readonly [number, number];
  flipY: boolean;
  maps: Partial<Record<LibraryTextureSlot, string>>;
  /** Omitted on Pascal and StageHarbour presets. */
  source?: LibraryMaterialSource;
  /** Physical width of one texture tile in millimetres, when the source documents it. */
  tileWidthMm?: number;
  /** Physical height of one texture tile in millimetres, when the source documents it. */
  tileHeightMm?: number;
};

/** StageHarbour-authored surface presets kept separate from the vendored Pascal catalog. */
export const STAGEHARBOUR_MATERIAL_PRESETS: readonly LibraryMaterial[] = [
  {
    id: 'laminate-white-gloss',
    label: 'White Gloss Laminate',
    category: 'laminate',
    surfaces: ['furniture', 'wall'],
    description: 'High-gloss white laminate (Schichtstoff weiß glänzend)',
    previewColor: '#f7f7f4',
    color: '#f7f7f4',
    roughness: 0.08,
    metalness: 0,
    repeat: [1, 1],
    flipY: true,
    maps: {},
  },
];

export const VENDORED_MATERIAL_LIBRARY: readonly LibraryMaterial[] = MATERIAL_LIBRARY_DATA;
export const POLYHAVEN_MATERIAL_LIBRARY: readonly LibraryMaterial[] = POLYHAVEN_MATERIAL_LIBRARY_DATA;
export const MATERIAL_LIBRARY: readonly LibraryMaterial[] = [
  ...MATERIAL_LIBRARY_DATA,
  ...STAGEHARBOUR_MATERIAL_PRESETS,
  ...POLYHAVEN_MATERIAL_LIBRARY_DATA,
];

const byId = new Map(MATERIAL_LIBRARY.map(item => [item.id, item]));

export function toLibraryRef(id: string) {
  return `${LIBRARY_REF_PREFIX}${id}`;
}

export function libraryIdFromRef(ref: string | undefined) {
  return ref?.startsWith(LIBRARY_REF_PREFIX) ? ref.slice(LIBRARY_REF_PREFIX.length) : undefined;
}

export function libraryMaterialById(id: string | undefined) {
  return id === undefined ? undefined : byId.get(id);
}

/** Resolves a stored `library:<id>` reference; unknown and malformed references give undefined. */
export function libraryMaterial(ref: string | undefined) {
  return libraryMaterialById(libraryIdFromRef(ref));
}

export function libraryTextureUrl(material: LibraryMaterial, slot: LibraryTextureSlot) {
  const path = material.maps[slot];
  return path ? libraryAssetUrl(path) : undefined;
}

/** A browser-displayable preview image, or undefined when the finish is a flat colour. */
export function libraryThumbnailUrl(material: LibraryMaterial) {
  return material.thumbnail ? libraryAssetUrl(material.thumbnail) : undefined;
}

/** Native tile size in millimetres: documented source size, otherwise `repeat` as tiles per metre. */
export function libraryTileSizeMm(material: Pick<LibraryMaterial, 'repeat' | 'tileWidthMm' | 'tileHeightMm'>) {
  return {
    widthMm: material.tileWidthMm ?? 1000 / material.repeat[0],
    heightMm: material.tileHeightMm ?? 1000 / material.repeat[1],
  };
}
