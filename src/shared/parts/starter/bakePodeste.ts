import { DECK_GEOMETRY_BAKE_HEIGHT_MM } from '../../stageDeck.js';
import { createPartContext, type PartDefinition, type PartVariant } from '../definition.js';
import { bakeResolvedSolidsToGeometry, type GeometryDocument } from '../modelGeometry/index.js';
import { resolvePart } from '../resolve.js';
import { STARTER_MATERIALS } from './materials.js';

export { DECK_GEOMETRY_BAKE_HEIGHT_MM };

/**
 * Bake plate+frame solids for one Bühnenelement size at the reference bake height.
 * Placement-scope H shifts the mesh at resolve time (see `DECK_GEOMETRY_BAKE_HEIGHT_MM`).
 */
export function bakeDeckModuleGeometry(
  deckLeg: PartDefinition,
  deck: PartDefinition,
  variantKey: string,
  heightMm = DECK_GEOMETRY_BAKE_HEIGHT_MM,
): GeometryDocument {
  const context = createPartContext({ materials: STARTER_MATERIALS, parts: [deckLeg, deck] });
  const resolved = resolvePart(deck, { variant: variantKey, values: { H: heightMm } }, context);
  const solids = resolved.solids.filter(solid => solid.path.length === 0);
  return bakeResolvedSolidsToGeometry(solids);
}

/** ADR 0015: bake Steckfuß height Varianten and Bühnenelement size Varianten. */
export function bakePodesteGeometry(deckLeg: PartDefinition, deck: PartDefinition): void {
  const legContext = createPartContext({ materials: STARTER_MATERIALS, parts: [deckLeg] });
  deckLeg.variants = (deckLeg.variants ?? []).map((variant: PartVariant) => {
    const resolved = resolvePart(deckLeg, { variant: variant.key }, legContext);
    return { ...variant, geometry: bakeResolvedSolidsToGeometry(resolved.solids) };
  });
  deck.variants = (deck.variants ?? []).map((variant: PartVariant) => ({
    ...variant,
    geometry: bakeDeckModuleGeometry(deckLeg, deck, variant.key, DECK_GEOMETRY_BAKE_HEIGHT_MM),
  }));
}
