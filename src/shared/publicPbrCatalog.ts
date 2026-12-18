/**
 * Curated CC0 PBR finishes from Poly Haven. Texture binaries are not vendored; the browser fetches
 * 1K JPEGs from dl.polyhaven.org at runtime. Poly Haven `dimensions` are millimetres of one tile.
 *
 * Ids are kebab-case `polyhaven-<asset>` so they fit `library:<id>` (`library:polyhaven-wood-floor`).
 */
import { polyHavenTextureUrl, polyHavenThumbnailUrl } from './assetHosts.js';

type LibraryTextureSlot = 'albedo' | 'normal' | 'roughness' | 'metalness' | 'ao';

type PublicPbrSpec = {
  assetId: string;
  id: string;
  label: string;
  category: string;
  surfaces: readonly string[];
  description: string;
  previewColor: string;
  roughness: number;
  metalness: number;
  /** Physical size of one texture tile, millimetres (Poly Haven `dimensions`, rounded). */
  tileWidthMm: number;
  tileHeightMm: number;
  albedo: 'diff' | 'diffuse' | 'albedo';
  metalMap?: boolean;
};

function mapsFor(spec: PublicPbrSpec): Partial<Record<LibraryTextureSlot, string>> {
  const maps: Partial<Record<LibraryTextureSlot, string>> = {
    albedo: polyHavenTextureUrl(spec.assetId, spec.albedo),
    normal: polyHavenTextureUrl(spec.assetId, 'nor_gl'),
    roughness: polyHavenTextureUrl(spec.assetId, 'rough'),
    ao: polyHavenTextureUrl(spec.assetId, 'ao'),
  };
  if (spec.metalMap) maps.metalness = polyHavenTextureUrl(spec.assetId, 'metal');
  return maps;
}

function toLibraryMaterial(spec: PublicPbrSpec) {
  return {
    id: spec.id,
    label: spec.label,
    category: spec.category,
    surfaces: spec.surfaces,
    description: spec.description,
    previewColor: spec.previewColor,
    thumbnail: polyHavenThumbnailUrl(spec.assetId),
    color: '#ffffff',
    roughness: spec.roughness,
    metalness: spec.metalness,
    // Repeats per metre, derived from the millimetre tile so floor tiling stays consistent.
    repeat: [1000 / spec.tileWidthMm, 1000 / spec.tileHeightMm] as const,
    flipY: true,
    maps: mapsFor(spec),
    source: 'polyhaven' as const,
    tileWidthMm: spec.tileWidthMm,
    tileHeightMm: spec.tileHeightMm,
  };
}

const SPECS: readonly PublicPbrSpec[] = [
  { assetId: 'wood_floor', id: 'polyhaven-wood-floor', label: 'Wood Floor', category: 'wood', surfaces: ['floor'], description: 'Poly Haven wood floor (CC0)', previewColor: '#a7753f', roughness: 0.55, metalness: 0, tileWidthMm: 1700, tileHeightMm: 1700, albedo: 'diff' },
  { assetId: 'wood_floor_worn', id: 'polyhaven-wood-floor-worn', label: 'Wood Floor Worn', category: 'wood', surfaces: ['floor'], description: 'Poly Haven worn wood floor (CC0)', previewColor: '#8a5a32', roughness: 0.65, metalness: 0, tileWidthMm: 2000, tileHeightMm: 2000, albedo: 'diff' },
  { assetId: 'plywood', id: 'polyhaven-plywood', label: 'Plywood', category: 'wood', surfaces: ['wall', 'furniture', 'floor'], description: 'Poly Haven plywood (CC0)', previewColor: '#c4a574', roughness: 0.7, metalness: 0, tileWidthMm: 500, tileHeightMm: 500, albedo: 'diff' },
  { assetId: 'oak_veneer_01', id: 'polyhaven-oak-veneer-01', label: 'Oak Veneer', category: 'wood', surfaces: ['furniture', 'wall'], description: 'Poly Haven oak veneer (CC0)', previewColor: '#b08958', roughness: 0.5, metalness: 0, tileWidthMm: 1830, tileHeightMm: 1830, albedo: 'diff' },
  { assetId: 'american_walnut_veneer', id: 'polyhaven-american-walnut-veneer', label: 'American Walnut Veneer', category: 'wood', surfaces: ['furniture', 'wall'], description: 'Poly Haven walnut veneer (CC0)', previewColor: '#6b4423', roughness: 0.45, metalness: 0, tileWidthMm: 1000, tileHeightMm: 1000, albedo: 'diff' },
  { assetId: 'wood_table_001', id: 'polyhaven-wood-table-001', label: 'Wood Table', category: 'wood', surfaces: ['furniture'], description: 'Poly Haven wood table top (CC0)', previewColor: '#8d5a32', roughness: 0.5, metalness: 0, tileWidthMm: 1500, tileHeightMm: 1500, albedo: 'diff' },
  { assetId: 'dark_wooden_planks', id: 'polyhaven-dark-wooden-planks', label: 'Dark Wooden Planks', category: 'wood', surfaces: ['floor', 'wall'], description: 'Poly Haven dark wooden planks (CC0)', previewColor: '#4a3424', roughness: 0.6, metalness: 0, tileWidthMm: 2000, tileHeightMm: 2000, albedo: 'diff' },
  { assetId: 'blue_painted_planks', id: 'polyhaven-blue-painted-planks', label: 'Blue Painted Planks', category: 'wood', surfaces: ['wall'], description: 'Poly Haven blue painted planks (CC0)', previewColor: '#3d5a73', roughness: 0.7, metalness: 0, tileWidthMm: 1000, tileHeightMm: 1000, albedo: 'diff' },
  { assetId: 'wood_planks_dirt', id: 'polyhaven-wood-planks-dirt', label: 'Dirty Wood Planks', category: 'wood', surfaces: ['wall', 'floor'], description: 'Poly Haven dirty wood planks (CC0)', previewColor: '#6e5438', roughness: 0.75, metalness: 0, tileWidthMm: 2000, tileHeightMm: 2000, albedo: 'diff' },
  { assetId: 'wood_cabinet_worn_long', id: 'polyhaven-wood-cabinet-worn-long', label: 'Worn Cabinet Wood', category: 'wood', surfaces: ['furniture', 'wall'], description: 'Poly Haven worn cabinet wood, 1000 × 500 mm tile (CC0)', previewColor: '#7a5535', roughness: 0.6, metalness: 0, tileWidthMm: 1000, tileHeightMm: 500, albedo: 'diff' },
  { assetId: 'laminate_floor_02', id: 'polyhaven-laminate-floor-02', label: 'Laminate Floor', category: 'laminate', surfaces: ['floor'], description: 'Poly Haven laminate floor (CC0)', previewColor: '#b08968', roughness: 0.4, metalness: 0, tileWidthMm: 1700, tileHeightMm: 1700, albedo: 'diff' },
  { assetId: 'concrete_floor', id: 'polyhaven-concrete-floor', label: 'Concrete Floor', category: 'concrete', surfaces: ['floor'], description: 'Poly Haven concrete floor (CC0)', previewColor: '#8a8884', roughness: 0.85, metalness: 0, tileWidthMm: 2080, tileHeightMm: 2080, albedo: 'diff' },
  { assetId: 'dirty_concrete', id: 'polyhaven-dirty-concrete', label: 'Dirty Concrete', category: 'concrete', surfaces: ['floor', 'outdoor'], description: 'Poly Haven dirty concrete (CC0)', previewColor: '#7a776f', roughness: 0.9, metalness: 0, tileWidthMm: 3000, tileHeightMm: 3000, albedo: 'diff' },
  { assetId: 'concrete_wall_007', id: 'polyhaven-concrete-wall-007', label: 'Concrete Wall', category: 'concrete', surfaces: ['wall'], description: 'Poly Haven concrete wall (CC0)', previewColor: '#9a9894', roughness: 0.85, metalness: 0, tileWidthMm: 2160, tileHeightMm: 2160, albedo: 'diff' },
  { assetId: 'painted_plaster_wall', id: 'polyhaven-painted-plaster-wall', label: 'Painted Plaster Wall', category: 'concrete', surfaces: ['wall', 'ceiling'], description: 'Poly Haven painted plaster (CC0)', previewColor: '#d4d0c8', roughness: 0.9, metalness: 0, tileWidthMm: 2000, tileHeightMm: 2000, albedo: 'diff' },
  { assetId: 'plastered_wall', id: 'polyhaven-plastered-wall', label: 'Plastered Wall', category: 'concrete', surfaces: ['wall'], description: 'Poly Haven plastered wall (CC0)', previewColor: '#cfcbc3', roughness: 0.9, metalness: 0, tileWidthMm: 2000, tileHeightMm: 2000, albedo: 'diff' },
  { assetId: 'beige_wall_001', id: 'polyhaven-beige-wall-001', label: 'Beige Wall', category: 'concrete', surfaces: ['wall'], description: 'Poly Haven beige plaster wall (CC0)', previewColor: '#cbb89a', roughness: 0.9, metalness: 0, tileWidthMm: 3000, tileHeightMm: 3000, albedo: 'diff' },
  { assetId: 'brick_wall_001', id: 'polyhaven-brick-wall-001', label: 'Brick Wall', category: 'brick', surfaces: ['wall', 'outdoor'], description: 'Poly Haven brick wall (CC0)', previewColor: '#8d5340', roughness: 0.85, metalness: 0, tileWidthMm: 3000, tileHeightMm: 3000, albedo: 'diffuse' },
  { assetId: 'rock_wall', id: 'polyhaven-rock-wall', label: 'Rock Wall', category: 'stone', surfaces: ['wall', 'outdoor'], description: 'Poly Haven rock wall (CC0)', previewColor: '#6e675c', roughness: 0.9, metalness: 0, tileWidthMm: 2000, tileHeightMm: 2000, albedo: 'diff' },
  { assetId: 'marble_01', id: 'polyhaven-marble-01', label: 'Marble', category: 'stone', surfaces: ['floor', 'wall'], description: 'Poly Haven marble (CC0)', previewColor: '#d8d4cc', roughness: 0.25, metalness: 0, tileWidthMm: 1500, tileHeightMm: 1500, albedo: 'diff' },
  { assetId: 'grey_cartago_01', id: 'polyhaven-grey-cartago-01', label: 'Grey Cartago Tile', category: 'tile', surfaces: ['floor'], description: 'Poly Haven grey stone tile (CC0)', previewColor: '#8b8a86', roughness: 0.45, metalness: 0, tileWidthMm: 750, tileHeightMm: 750, albedo: 'diff' },
  { assetId: 'anti_skid_tiles', id: 'polyhaven-anti-skid-tiles', label: 'Anti-skid Tiles', category: 'tile', surfaces: ['floor'], description: 'Poly Haven anti-skid floor tiles (CC0)', previewColor: '#6a6864', roughness: 0.7, metalness: 0, tileWidthMm: 1800, tileHeightMm: 1800, albedo: 'diff' },
  { assetId: 'interior_tiles', id: 'polyhaven-interior-tiles', label: 'Interior Tiles', category: 'tile', surfaces: ['floor', 'wall'], description: 'Poly Haven interior tiles (CC0)', previewColor: '#c5c0b8', roughness: 0.4, metalness: 0, tileWidthMm: 1900, tileHeightMm: 1900, albedo: 'diff' },
  { assetId: 'terrazzo_tiles', id: 'polyhaven-terrazzo-tiles', label: 'Terrazzo Tiles', category: 'tile', surfaces: ['floor'], description: 'Poly Haven terrazzo tiles (CC0)', previewColor: '#b7b1a8', roughness: 0.4, metalness: 0, tileWidthMm: 2000, tileHeightMm: 2000, albedo: 'diff' },
  { assetId: 'metal_plate', id: 'polyhaven-metal-plate', label: 'Metal Plate', category: 'metal', surfaces: ['floor', 'furniture'], description: 'Poly Haven metal plate (CC0)', previewColor: '#8a8d90', roughness: 0.4, metalness: 0.85, tileWidthMm: 500, tileHeightMm: 500, albedo: 'diff', metalMap: true },
  { assetId: 'corrugated_iron', id: 'polyhaven-corrugated-iron', label: 'Corrugated Iron', category: 'metal', surfaces: ['wall', 'roof'], description: 'Poly Haven corrugated iron (CC0)', previewColor: '#7d8084', roughness: 0.45, metalness: 0.8, tileWidthMm: 1120, tileHeightMm: 1120, albedo: 'diff', metalMap: true },
  { assetId: 'metal_grate_rusty', id: 'polyhaven-metal-grate-rusty', label: 'Rusty Metal Grate', category: 'metal', surfaces: ['floor', 'outdoor'], description: 'Poly Haven rusty metal grate (CC0)', previewColor: '#6a4a32', roughness: 0.7, metalness: 0.6, tileWidthMm: 500, tileHeightMm: 500, albedo: 'diff', metalMap: true },
  { assetId: 'rusty_metal_02', id: 'polyhaven-rusty-metal-02', label: 'Rusty Metal', category: 'metal', surfaces: ['wall', 'furniture'], description: 'Poly Haven rusty metal (CC0)', previewColor: '#6e4630', roughness: 0.7, metalness: 0.55, tileWidthMm: 1000, tileHeightMm: 1000, albedo: 'diff' },
  { assetId: 'brown_leather', id: 'polyhaven-brown-leather', label: 'Brown Leather', category: 'leather', surfaces: ['furniture'], description: 'Poly Haven brown leather (CC0)', previewColor: '#6b3e24', roughness: 0.55, metalness: 0, tileWidthMm: 400, tileHeightMm: 400, albedo: 'albedo' },
  { assetId: 'leather_white', id: 'polyhaven-leather-white', label: 'White Leather', category: 'leather', surfaces: ['furniture'], description: 'Poly Haven white leather (CC0)', previewColor: '#e4ddd4', roughness: 0.5, metalness: 0, tileWidthMm: 300, tileHeightMm: 300, albedo: 'diff' },
  { assetId: 'denim_fabric', id: 'polyhaven-denim-fabric', label: 'Denim', category: 'fabric', surfaces: ['furniture'], description: 'Poly Haven denim (CC0)', previewColor: '#3a4f6a', roughness: 0.9, metalness: 0, tileWidthMm: 100, tileHeightMm: 100, albedo: 'diff' },
  { assetId: 'hessian_230', id: 'polyhaven-hessian-230', label: 'Hessian', category: 'fabric', surfaces: ['furniture', 'wall'], description: 'Poly Haven hessian / burlap (CC0)', previewColor: '#b9a57a', roughness: 0.95, metalness: 0, tileWidthMm: 269, tileHeightMm: 267, albedo: 'diff' },
  { assetId: 'roof_07', id: 'polyhaven-roof-07', label: 'Roof Shingles', category: 'roofing', surfaces: ['roof'], description: 'Poly Haven roof shingles (CC0)', previewColor: '#5a534c', roughness: 0.9, metalness: 0, tileWidthMm: 2000, tileHeightMm: 2000, albedo: 'diff' },
  { assetId: 'clay_roof_tiles', id: 'polyhaven-clay-roof-tiles', label: 'Clay Roof Tiles', category: 'roofing', surfaces: ['roof'], description: 'Poly Haven clay roof tiles (CC0)', previewColor: '#8a4a32', roughness: 0.85, metalness: 0, tileWidthMm: 4000, tileHeightMm: 4000, albedo: 'diff' },
  { assetId: 'asphalt_02', id: 'polyhaven-asphalt-02', label: 'Asphalt', category: 'ground', surfaces: ['outdoor', 'floor'], description: 'Poly Haven asphalt (CC0)', previewColor: '#3f3f3d', roughness: 0.9, metalness: 0, tileWidthMm: 3000, tileHeightMm: 3000, albedo: 'diff' },
];

export const POLYHAVEN_MATERIAL_LIBRARY = SPECS.map(toLibraryMaterial);
