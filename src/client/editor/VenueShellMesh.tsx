import { useEffect, useMemo } from 'react';
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Uint32BufferAttribute } from 'three';
import type { GeometryDocument } from '../../shared/parts/modelGeometry/document.js';
import { placementOf } from '../../shared/parts/modelGeometry/placement.js';

/** Draws the Hallenschale placement mesh in the millimetre stage group (ADR 0016). */
export function VenueShellMesh({ shell }: { shell: GeometryDocument | undefined }) {
  const geometry = useMemo(() => {
    if (!shell?.bodies.length) return undefined;
    const place = placementOf(shell);
    if (place.triangleCount < 1) return undefined;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(place.mesh.positions, 3));
    geo.setIndex(new Uint32BufferAttribute(new Uint32Array(place.mesh.indices), 1));
    geo.computeVertexNormals();
    return geo;
  }, [shell]);
  useEffect(() => () => { geometry?.dispose(); }, [geometry]);
  if (!geometry) return null;
  return <mesh geometry={geometry} data-testid="venue-shell-mesh" raycast={() => null} dispose={null}>
    <meshStandardMaterial color="#9aa3ad" roughness={0.85} metalness={0.05} side={DoubleSide} />
  </mesh>;
}
