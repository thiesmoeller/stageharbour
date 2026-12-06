import type { Layout, LayoutObject, VenueGeometry } from '../../shared/layout.js';
import { layoutSupportOptions, resolveLayoutObjectDetails, type LayoutPartIndex } from '../../shared/layoutObjects.js';
import { transformLayoutGesture } from '../../shared/plannerTransforms.js';

export function previewPartPlacement(
  layout: Layout, object: LayoutObject, venue: VenueGeometry, catalog: LayoutPartIndex, bypass: boolean,
) {
  const draft = { ...layout, objects: [...layout.objects, object] };
  const { objects } = resolveLayoutObjectDetails(draft, catalog, layoutSupportOptions(venue));
  return transformLayoutGesture(draft, venue, [{ kind: 'object', id: object.id }],
    { x: 0, y: 0, rotation: 0 }, 'translate', bypass, objects);
}
