import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyGeometryDocument } from '../src/shared/parts/modelGeometry/document.js';
import { drawClosedOutline, extrudeFace } from '../src/shared/parts/modelGeometry/edit.js';
import { placementOf } from '../src/shared/parts/modelGeometry/placement.js';
import { documentValid, loopPositions } from '../src/shared/parts/modelGeometry/validate.js';
import { repairSelfIntersectingRing } from '../src/shared/parts/modelGeometry/polygonRepair.js';

/** Regular {n/2} star tip vertices in XZ (y = 0), connected in star order. */
function starTips(r: number, n = 5) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 4 * Math.PI) / n;
    pts.push({ x: r * Math.cos(a), y: 0, z: r * Math.sin(a) });
  }
  return pts;
}

function meshArea(placement: ReturnType<typeof placementOf>) {
  let area = 0;
  const { positions: p, indices: idx } = placement.mesh;
  for (let i = 0; i < idx.length; i += 3) {
    const ia = idx[i]!, ib = idx[i + 1]!, ic = idx[i + 2]!;
    const ax = p[ia * 3]!, ay = p[ia * 3 + 1]!, az = p[ia * 3 + 2]!;
    const bx = p[ib * 3]!, by = p[ib * 3 + 1]!, bz = p[ib * 3 + 2]!;
    const cx = p[ic * 3]!, cy = p[ic * 3 + 1]!, cz = p[ic * 3 + 2]!;
    area += 0.5 * Math.hypot(
      (by - ay) * (cz - az) - (bz - az) * (cy - ay),
      (bz - az) * (cx - ax) - (bx - ax) * (cz - az),
      (bx - ax) * (cy - ay) - (by - ay) * (cx - ax),
    );
  }
  return area;
}

test('repair turns a pentagram into a simple 10-vertex star outline', () => {
  const tips = starTips(200).map(p => ({ x: p.x, y: p.z }));
  const repaired = repairSelfIntersectingRing(tips);
  assert.ok(repaired);
  assert.equal(repaired.length, 10);
  // No remaining self-intersections.
  assert.equal(repairSelfIntersectingRing(repaired), undefined);
});

test('a simple rectangle is left alone', () => {
  const rect = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
  assert.equal(repairSelfIntersectingRing(rect), undefined);
});

test('closed star polyline becomes a solid face that extrudes cleanly', () => {
  const plane = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 } };
  const drawn = drawClosedOutline(emptyGeometryDocument(), { plane, points: starTips(200), closed: true });
  assert.equal(drawn.ok, true);
  if (!drawn.ok) return;
  assert.equal(documentValid(drawn.document).ok, true);
  const face = drawn.document.faces.find(f => f.id === drawn.faceId)!;
  assert.equal(loopPositions(drawn.document, face.outer).length, 10, 'star outline is the simple 10-gon');
  const placement = placementOf(drawn.document);
  assert.ok(placement.triangleCount >= 8);
  const area = meshArea(placement);
  // Solid {5/2} star with tip radius 200 ≈ 44900 mm² (not the broken ~111k fill).
  assert.ok(area > 40_000 && area < 55_000, `area ${area}`);
  const extruded = extrudeFace(drawn.document, drawn.faceId!, 25);
  assert.equal(extruded.ok, true);
  if (!extruded.ok) return;
  assert.equal(documentValid(extruded.document).ok, true);
  assert.ok(placementOf(extruded.document).triangleCount > 20);
});
