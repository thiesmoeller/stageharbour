/**
 * ADR 0014 acceptance sequence: draw → pull → taper → rotate edge → cut →
 * reshape corner; placement representation; invalid drag keeps prior.
 * Seam: src/shared/parts/modelGeometry (document + edits + placement, no viewport).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPartContext, partDefinitionSchema, type PartDefinition } from '../src/shared/parts/definition.js';
import { buildPartGeometry } from '../src/shared/parts/geometry.js';
import type { Vec3 } from '../src/shared/parts/math.js';
import {
  bodyEdges,
  bodyFaces,
  commitGesture,
  documentValid,
  drawClosedOutline,
  drawOnFace,
  emptyGeometryDocument,
  extrudeFace,
  moveEdge,
  moveVertex,
  parseGeometryDocument,
  placementOf,
  pushPullRegion,
  rotateEdge,
  splitFaceByPolyline,
  splitGeometryBody,
  startSession,
  undoGesture,
  type GeometryDocument,
} from '../src/shared/parts/modelGeometry/index.js';
import { resolvePart } from '../src/shared/parts/resolve.js';
import { fixtureId } from './helpers/partsFixtures.js';

const near = (a: Vec3, b: Vec3, tolerance = 1e-3) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= tolerance;

const show = (v: Vec3) => `(${v.x.toFixed(3)}, ${v.y.toFixed(3)}, ${v.z.toFixed(3)})`;

/** Work plane: xz floor, +Y up (part-local). */
const FLOOR = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 } };

function ok<T extends { ok: true } | { ok: false; message: string }>(result: T): Extract<T, { ok: true }> {
  assert.ok(result.ok, result.ok ? '' : result.message);
  return result as Extract<T, { ok: true }>;
}

function bodyOf(doc: GeometryDocument) {
  assert.equal(doc.bodies.length, 1);
  return doc.bodies[0]!;
}

test('empty geometry document round-trips through the schema', () => {
  const doc = emptyGeometryDocument();
  const parsed = parseGeometryDocument(doc);
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.deepEqual(parsed.document, doc);
});

test('ADR 0014: tapered plywood with through-opening, placement and invalid drag', () => {
  let doc = emptyGeometryDocument();

  // Draw a 1200 × 800 rectangle on the floor.
  const drawn = ok(drawClosedOutline(doc, {
    plane: FLOOR,
    points: [
      { x: -600, y: 0, z: -400 },
      { x: 600, y: 0, z: -400 },
      { x: 600, y: 0, z: 400 },
      { x: -600, y: 0, z: 400 },
    ],
  }));
  doc = drawn.document;
  assert.equal(doc.faces.length, 1);
  assert.equal(doc.bodies.length, 0, 'loose face is not yet a body');
  assert.ok(drawn.faceId);
  const faceId = drawn.faceId;

  // Pull to typed thickness 18 mm.
  const extruded = ok(extrudeFace(doc, faceId, 18));
  doc = extruded.document;
  const body = bodyOf(doc);
  assert.equal(body.solid, true);
  assert.equal(bodyFaces(doc, body).length, 6);
  const place0 = placementOf(doc);
  assert.equal(place0.triangleCount, 12, 'all six box faces triangulate (two tris each)');
  assert.ok(Math.abs(place0.bounds.max.y - place0.bounds.min.y - 18) < 1e-3);
  assert.ok(near(place0.insertionPoint, { x: 0, y: 0, z: 0 }), show(place0.insertionPoint));

  // Move the +X edge inward to taper (bottom edge at x=600 moves to x=400).
  const rightEdge = bodyEdges(doc, body).find(edge => {
    const [a, b] = edge.vertexIds.map(id => doc.vertices.find(v => v.id === id)!);
    return (near(a!.position, { x: 600, y: 0, z: -400 }) && near(b!.position, { x: 600, y: 0, z: 400 }))
      || (near(a!.position, { x: 600, y: 0, z: 400 }) && near(b!.position, { x: 600, y: 0, z: -400 }));
  });
  assert.ok(rightEdge, 'bottom right edge');
  const rightEdgeId = rightEdge.id;
  doc = ok(moveEdge(doc, rightEdgeId, { x: -200, y: 0, z: 0 })).document;

  for (const vid of rightEdge.vertexIds) {
    const v = doc.vertices.find(item => item.id === vid)!;
    assert.ok(Math.abs(v.position.x - 400) < 1e-3, show(v.position));
  }

  // Rotate the top right edge 90° about Y at its midpoint.
  const topRight = bodyEdges(doc, bodyOf(doc)).find(edge => {
    const verts = edge.vertexIds.map(id => doc.vertices.find(v => v.id === id)!);
    return verts.every(v => Math.abs(v.position.y - 18) < 1e-3 && Math.abs(v.position.x - 400) < 1e-3);
  });
  assert.ok(topRight, 'top right edge after taper');
  const [ra, rb] = topRight.vertexIds.map(id => doc.vertices.find(v => v.id === id)!);
  const mid = {
    x: (ra!.position.x + rb!.position.x) / 2,
    y: (ra!.position.y + rb!.position.y) / 2,
    z: (ra!.position.z + rb!.position.z) / 2,
  };
  doc = ok(rotateEdge(doc, topRight.id, {
    pivot: mid,
    axis: { x: 0, y: 1, z: 0 },
    degrees: 90,
  })).document;

  // Draw a second outline on the top face and push through.
  const topFace = bodyFaces(doc, bodyOf(doc)).find(face => {
    const n = face.normal;
    return Math.abs(n.x) < 1e-3 && Math.abs(n.y - 1) < 1e-3 && Math.abs(n.z) < 1e-3;
  });
  assert.ok(topFace, 'top face');
  const imprint = ok(drawOnFace(doc, topFace.id, [
    { x: -100, y: 18, z: -100 },
    { x: 100, y: 18, z: -100 },
    { x: 100, y: 18, z: 100 },
    { x: -100, y: 18, z: 100 },
  ]));
  doc = imprint.document;
  assert.ok(imprint.regionId);

  const cut = ok(pushPullRegion(doc, imprint.regionId, -18));
  doc = cut.document;
  assert.equal(cut.kind, 'through');

  // Move a corner; adjacent geometry follows (stable ids).
  const corner = doc.vertices.find(v =>
    near(v.position, { x: -600, y: 0, z: -400 }) || near(v.position, { x: -600, y: 18, z: -400 }),
  );
  assert.ok(corner, 'outer corner');
  const beforeIds = new Set(doc.vertices.map(v => v.id));
  doc = ok(moveVertex(doc, corner.id, { x: 50, y: 0, z: 50 })).document;
  assert.ok([...beforeIds].every(id => doc.vertices.some(v => v.id === id)), 'vertex ids stay stable');

  // Blind recess on the top face.
  const topAgain = bodyFaces(doc, bodyOf(doc)).find(face => Math.abs(face.normal.y - 1) < 1e-3);
  assert.ok(topAgain);
  const recessDraw = ok(drawOnFace(doc, topAgain.id, [
    { x: -500, y: 18, z: 200 },
    { x: -400, y: 18, z: 200 },
    { x: -400, y: 18, z: 300 },
    { x: -500, y: 18, z: 300 },
  ]));
  doc = recessDraw.document;
  const recess = ok(pushPullRegion(doc, recessDraw.regionId, -6));
  doc = recess.document;
  assert.equal(recess.kind, 'blind');

  // Opening that meets an outer edge (notch).
  const topForNotch = bodyFaces(doc, bodyOf(doc)).find(face => Math.abs(face.normal.y - 1) < 1e-3);
  assert.ok(topForNotch);
  const notchDraw = ok(drawOnFace(doc, topForNotch.id, [
    { x: -600, y: 18, z: -50 },
    { x: -500, y: 18, z: -50 },
    { x: -500, y: 18, z: 50 },
    { x: -600, y: 18, z: 50 },
  ]));
  doc = notchDraw.document;
  const notch = ok(pushPullRegion(doc, notchDraw.regionId, -18));
  doc = notch.document;
  assert.equal(notch.kind, 'through');

  // Unfinished open contour can coexist with a valid solid.
  const open = ok(drawClosedOutline(doc, {
    plane: FLOOR,
    points: [
      { x: 800, y: 0, z: 0 },
      { x: 900, y: 0, z: 0 },
      { x: 900, y: 0, z: 100 },
    ],
    closed: false,
  }));
  doc = open.document;
  assert.ok(bodyOf(doc).solid);
  assert.ok(doc.openContours.length > 0, 'open contour present');

  // Invalid drag leaves previous geometry intact.
  const snapshot = structuredClone(doc);
  const bad = moveVertex(doc, corner.id, { x: 1e9, y: 0, z: 0 });
  assert.equal(bad.ok, false);
  assert.deepEqual(doc, snapshot);

  // Placement: shared mesh, plan outline, dimensions, insertion point.
  const place = placementOf(doc);
  assert.ok(place.mesh.positions.length >= 9);
  assert.ok(place.mesh.indices.length >= 3);
  assert.ok(place.planOutline.length >= 3);
  assert.ok(near(place.insertionPoint, {
    x: (place.bounds.min.x + place.bounds.max.x) / 2,
    y: place.bounds.min.y,
    z: (place.bounds.min.z + place.bounds.max.z) / 2,
  }, 1));
  assert.ok(place.triangleCount > 0);

  // Geometry-only part places without construction metadata.
  assert.equal(place.stock, undefined);
  assert.equal(place.cutList, undefined);
});

test('session undo restores the previous committed gesture', () => {
  let doc = emptyGeometryDocument();
  const drawn = ok(drawClosedOutline(doc, {
    plane: FLOOR,
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 100, y: 0, z: 0 },
      { x: 100, y: 0, z: 100 },
      { x: 0, y: 0, z: 100 },
    ],
  }));
  let session = startSession(drawn.document);
  const extruded = ok(extrudeFace(session.current, drawn.faceId!, 18));
  session = commitGesture(session, extruded.document);
  assert.equal(session.current.bodies.length, 1);
  session = undoGesture(session);
  assert.equal(session.current.bodies.length, 0);
  assert.equal(session.current.faces.length, 1);
});

test('geometry Bauteil resolves to a placement mesh; a new revision leaves the old pin unchanged', () => {
  const drawn = ok(drawClosedOutline(emptyGeometryDocument(), {
    plane: FLOOR,
    points: [
      { x: -500, y: 0, z: -300 },
      { x: 500, y: 0, z: -300 },
      { x: 500, y: 0, z: 300 },
      { x: -500, y: 0, z: 300 },
    ],
  }));
  const extruded = ok(extrudeFace(drawn.document, drawn.faceId!, 18));
  const rev1: PartDefinition = {
    id: fixtureId(1401),
    revision: 1,
    name: 'Sperrholz zugespitzt',
    category: 'Test',
    parameters: [],
    bodies: [],
    geometry: extruded.document,
    traits: { stock: 'none' },
  };
  assert.equal(partDefinitionSchema.safeParse(rev1).success, true);

  const context = createPartContext({ materials: [] });
  const resolved1 = resolvePart(rev1, {}, context);
  assert.ok(resolved1.placementMesh);
  assert.equal(resolved1.placementMesh!.indices.length / 3, 12, 'box placement mesh has all six faces');
  assert.ok(resolved1.bounds.max.y - resolved1.bounds.min.y >= 17);
  assert.deepEqual(resolved1.part, { id: rev1.id, revision: 1 });
  const mesh1 = buildPartGeometry(resolved1);
  assert.ok(mesh1.geometry.getAttribute('position').count > 0);

  const edge = bodyEdges(extruded.document, extruded.document.bodies[0]!).find(e => {
    const [a, b] = e.vertexIds.map(id => extruded.document.vertices.find(v => v.id === id)!);
    return Math.abs(a!.position.x - 500) < 1 && Math.abs(b!.position.x - 500) < 1;
  });
  assert.ok(edge);
  const tapered = ok(moveEdge(extruded.document, edge.id, { x: -100, y: 0, z: 0 }));
  const rev2: PartDefinition = { ...rev1, revision: 2, geometry: tapered.document };
  const resolved2 = resolvePart(rev2, {}, context);
  assert.deepEqual(resolved2.part, { id: rev1.id, revision: 2 });

  // Earlier placements still pin revision 1.
  const stillOld = resolvePart(rev1, {}, context);
  assert.deepEqual(stillOld.part.revision, 1);
  assert.ok(Math.abs(stillOld.bounds.max.x - resolved1.bounds.max.x) < 1e-6);
  assert.ok(Math.abs(resolved2.bounds.max.x - resolved1.bounds.max.x) > 50);
});

test('open polyline across a body face splits it into two coplanar faces', () => {
  let doc = emptyGeometryDocument();
  const drawn = ok(drawClosedOutline(doc, {
    plane: FLOOR,
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 200, y: 0, z: 0 },
      { x: 200, y: 0, z: 100 },
      { x: 0, y: 0, z: 100 },
    ],
  }));
  doc = drawn.document;
  const extruded = ok(extrudeFace(doc, drawn.faceId!, 18));
  doc = extruded.document;
  const body = bodyOf(doc);
  const top = bodyFaces(doc, body).find(f => f.normal.y > 0.9)!;
  assert.ok(top);
  const facesBefore = body.faceIds.length;

  // Midpoints of the two long edges (z=0 and z=100) at y=18.
  const split = ok(splitFaceByPolyline(doc, top.id, [
    { x: 100, y: 18, z: 0 },
    { x: 100, y: 18, z: 100 },
  ]));
  doc = split.document;
  const bodyAfter = bodyOf(doc);
  assert.equal(bodyAfter.faceIds.length, facesBefore + 1, 'one face becomes two');
  assert.equal(doc.faces.some(f => f.id === top.id), false, 'original face removed');
  const tops = bodyFaces(doc, bodyAfter).filter(f => f.normal.y > 0.9);
  assert.equal(tops.length, 2);
  for (const face of tops) {
    assert.equal(face.role, 'face');
    assert.ok(face.outer.edgeIds.length >= 3);
  }
  assert.equal(documentValid(doc).ok, true);
});

test('polyline that does not reach both boundaries is refused', () => {
  let doc = emptyGeometryDocument();
  const drawn = ok(drawClosedOutline(doc, {
    plane: FLOOR,
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 200, y: 0, z: 0 },
      { x: 200, y: 0, z: 100 },
      { x: 0, y: 0, z: 100 },
    ],
  }));
  const extruded = ok(extrudeFace(drawn.document, drawn.faceId!, 18));
  doc = extruded.document;
  const top = bodyFaces(doc, bodyOf(doc)).find(f => f.normal.y > 0.9)!;
  const refused = splitFaceByPolyline(doc, top.id, [
    { x: 50, y: 18, z: 50 },
    { x: 150, y: 18, z: 50 },
  ]);
  assert.equal(refused.ok, false);
});

test('splitGeometryBody cuts an extruded box into two independent bodies', () => {
  let doc = emptyGeometryDocument();
  const drawn = ok(drawClosedOutline(doc, {
    plane: FLOOR,
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 400, y: 0, z: 0 },
      { x: 400, y: 0, z: 200 },
      { x: 0, y: 0, z: 200 },
    ],
  }));
  const extruded = ok(extrudeFace(drawn.document, drawn.faceId!, 18));
  doc = extruded.document;
  const bodyId = bodyOf(doc).id;
  const split = ok(splitGeometryBody(doc, bodyId, { x: 1, y: 0, z: 0 }, { x: 150, y: 9, z: 100 }));
  doc = split.document;
  assert.equal(doc.bodies.length, 2);
  assert.equal(doc.faces.filter(f => f.role === 'face').length, 12);
  assert.ok(documentValid(doc).ok);
  const widths = doc.bodies.map(b => {
    const xs = b.vertexIds.map(id => doc.vertices.find(v => v.id === id)!.position.x);
    return Math.max(...xs) - Math.min(...xs);
  }).sort((a, b) => a - b);
  assert.ok(Math.abs(widths[0]! - 150) < 1e-3);
  assert.ok(Math.abs(widths[1]! - 250) < 1e-3);
});
