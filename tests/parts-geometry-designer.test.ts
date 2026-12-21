import assert from 'node:assert/strict';
import test from 'node:test';
import { newPartDefinition } from '../src/client/designer/draft.js';
import { createPartContext, partDefinitionSchema } from '../src/shared/parts/definition.js';
import { buildAuthoredGeometry } from '../src/shared/parts/geometry.js';
import { handleForGeometryFace, handleForPick } from '../src/shared/parts/handles.js';
import {
  addGeometryOutline, addGeometryRect, applyPartPaint, geometryDrawableCount, geometryExtrudePreview, geometryFaceBoundaryCandidates,
  geometryFaceLoop, geometryHandles, geometryInferenceCandidates, geometryPickSolids, imprintGeometryOutline,
  moveGeometrySelection, pushPullGeometryFace, rotateGeometrySelection, setGeometryBodyFinish,
  setGeometryBodyMaterial, setGeometryFaceFinish, splitGeometryBodyAt, splitGeometryFaceByPolyline, usesEditableGeometry,
} from '../src/shared/parts/modelGeometry/designerBridge.js';
import { resolvePart } from '../src/shared/parts/resolve.js';
import { fixtureId } from './helpers/partsFixtures.js';

test('Neu starts as editable geometry; rect then pull yields a solid placement mesh', () => {
  let definition = newPartDefinition(fixtureId(1410), []);
  assert.equal(usesEditableGeometry(definition), true);
  assert.equal(geometryDrawableCount(definition), 0);

  const drawn = addGeometryRect(definition, {
    corner: { x: 0, y: 0, z: 0 },
    opposite: { x: 1200, y: 0, z: 600 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok, drawn.ok ? '' : drawn.message);
  definition = drawn.definition;
  assert.equal(geometryDrawableCount(definition), 1);
  const handles = geometryHandles(definition);
  assert.equal(handles.length, 1);
  assert.equal(handles[0]!.side, 'front');

  const pulled = pushPullGeometryFace(definition, handles[0]!, 18);
  assert.ok(pulled.ok, pulled.ok ? '' : pulled.message);
  definition = pulled.definition;
  assert.equal(geometryDrawableCount(definition), 1);
  assert.ok((definition.geometry?.bodies.length ?? 0) >= 1);

  const resolved = resolvePart(definition, {}, createPartContext({ materials: [] }));
  assert.ok(resolved.placementMesh);
  assert.ok(resolved.placementMesh!.indices.length >= 3);
  assert.ok(Math.abs(resolved.bounds.max.y - resolved.bounds.min.y - 18) < 1e-3);
});

test('a second push/pull moves a body face and changes the height', () => {
  let definition = newPartDefinition(fixtureId(1412), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: -100, y: 0, z: -50 },
    opposite: { x: 100, y: 0, z: 50 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const first = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(first.ok, first.ok ? '' : first.message);
  definition = first.definition;

  const top = geometryHandles(definition).find(h => Math.abs(h.axis.y - 1) < 1e-3);
  assert.ok(top, 'top face handle');
  assert.ok((top.measure?.value ?? 0) >= 17);
  const taller = pushPullGeometryFace(definition, top, 32);
  assert.ok(taller.ok, taller.ok ? '' : taller.message);
  const resolved = resolvePart(taller.definition, {}, createPartContext({ materials: [] }));
  assert.ok(Math.abs(resolved.bounds.max.y - resolved.bounds.min.y - 50) < 1e-3);
});

test('Ctrl+Neu leaves the face and creates a second body; material sticks on a body', () => {
  let definition = newPartDefinition(fixtureId(1413), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: 0, y: 0, z: 0 },
    opposite: { x: 400, y: 0, z: 200 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const first = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(first.ok, first.ok ? '' : first.message);
  definition = first.definition;
  assert.equal(definition.geometry?.bodies.length, 1);

  const top = geometryHandles(definition).find(h => Math.abs(h.axis.y - 1) < 1e-3);
  assert.ok(top);
  const neu = pushPullGeometryFace(definition, top, 40, true);
  assert.ok(neu.ok, neu.ok ? '' : neu.message);
  definition = neu.definition;
  assert.equal(definition.geometry?.bodies.length, 2, 'Ctrl+Neu adds a second body');
  const resolved = resolvePart(definition, {}, createPartContext({ materials: [] }));
  assert.ok(resolved.bounds.max.y - resolved.bounds.min.y >= 57);

  const bodyId = definition.geometry!.bodies[0]!.id;
  const withMat = setGeometryBodyMaterial(definition, bodyId, 'sperrholz-18');
  assert.ok(withMat.ok);
  assert.equal(withMat.definition.geometry?.bodies.find(b => b.id === bodyId)?.material, 'sperrholz-18');

  // Push/pull on the new body must thicken it (shared verts), not float a lone face.
  const before = resolvePart(definition, {}, createPartContext({ materials: [] }));
  const heightBefore = before.bounds.max.y - before.bounds.min.y;
  const neuTop = geometryHandles(definition)
    .filter(h => h.body === definition.geometry!.bodies[1]!.id)
    .find(h => Math.abs(h.axis.y - 1) < 1e-3);
  assert.ok(neuTop, 'top face of the Ctrl+Neu body');
  const taller = pushPullGeometryFace(definition, neuTop, 25);
  assert.ok(taller.ok, taller.ok ? '' : taller.message);
  const after = resolvePart(taller.definition, {}, createPartContext({ materials: [] }));
  assert.ok(
    after.bounds.max.y - after.bounds.min.y >= heightBefore + 24,
    `expected thicken, got ${after.bounds.max.y - after.bounds.min.y} from ${heightBefore}`,
  );
  assert.equal(taller.definition.geometry?.bodies[1]!.faceIds.length, 6, 'new body stays a closed box');
});

test('polygon on a body face then push through cuts a hole', () => {
  let definition = newPartDefinition(fixtureId(1414), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: -500, y: 0, z: -400 },
    opposite: { x: 500, y: 0, z: 400 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const slab = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(slab.ok);
  definition = slab.definition;
  const top = geometryHandles(definition).find(h => Math.abs(h.axis.y - 1) < 1e-3);
  assert.ok(top);
  const hostFaceId = top.name.slice('face:'.length);

  const imprint = imprintGeometryOutline(definition, {
    hostFaceId,
    points: [
      { x: -80, y: 18, z: -60 },
      { x: 80, y: 18, z: -60 },
      { x: 80, y: 18, z: 60 },
      { x: -80, y: 18, z: 60 },
    ],
  });
  assert.ok(imprint.ok, imprint.ok ? '' : imprint.message);
  definition = imprint.definition;
  const region = definition.geometry!.faces.find(f => f.id === imprint.key);
  assert.equal(region?.role, 'region');
  const regionHandle = geometryHandles(definition).find(h => h.name === `face:${imprint.key}`);
  assert.ok(regionHandle, 'region is push/pullable');

  const cut = pushPullGeometryFace(definition, regionHandle, -18);
  assert.ok(cut.ok, cut.ok ? '' : cut.message);
  definition = cut.definition;
  assert.equal(definition.geometry!.faces.some(f => f.id === imprint.key), false, 'region consumed');
  const host = definition.geometry!.faces.find(f => f.id === hostFaceId);
  assert.ok((host?.holes.length ?? 0) >= 1, 'host face has a hole');
  const resolved = resolvePart(definition, {}, createPartContext({ materials: [] }));
  assert.ok(resolved.placementMesh);
  assert.ok(resolved.placementMesh!.indices.length / 3 > 12, 'cut mesh has opening walls');
  // Top face must keep an annulus: no triangle centroid may sit inside the hole.
  const { positions, indices } = resolved.placementMesh!;
  let insideHole = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    const y = (positions[a + 1]! + positions[b + 1]! + positions[c + 1]!) / 3;
    if (Math.abs(y - 18) > 0.5) continue;
    const x = (positions[a]! + positions[b]! + positions[c]!) / 3;
    const z = (positions[a + 2]! + positions[b + 2]! + positions[c + 2]!) / 3;
    if (x > -80 && x < 80 && z > -60 && z < 60) insideHole++;
  }
  assert.equal(insideHole, 0, 'hole must be empty on the top face');
});

test('geometry pick solids ignore hole interiors (hover does not light the removed patch)', () => {
  let definition = newPartDefinition(fixtureId(1420), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: -500, y: 0, z: -400 },
    opposite: { x: 500, y: 0, z: 400 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const slab = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(slab.ok);
  definition = slab.definition;
  const top = geometryHandles(definition).find(h => Math.abs(h.axis.y - 1) < 1e-3)!;
  const hostFaceId = top.name.slice('face:'.length);
  const imprint = imprintGeometryOutline(definition, {
    hostFaceId,
    points: [
      { x: -80, y: 18, z: -60 },
      { x: 80, y: 18, z: -60 },
      { x: 80, y: 18, z: 60 },
      { x: -80, y: 18, z: 60 },
    ],
  });
  assert.ok(imprint.ok);
  const cut = pushPullGeometryFace(imprint.definition, geometryHandles(imprint.definition).find(h => h.name === `face:${imprint.key}`)!, -18);
  assert.ok(cut.ok);
  definition = cut.definition;

  const hostPick = geometryPickSolids(definition).find(pick => pick.faceId === hostFaceId);
  assert.ok(hostPick, 'host pick mesh exists');
  let insideHole = 0;
  for (let i = 0; i < hostPick.indices.length; i += 3) {
    const a = hostPick.indices[i]! * 3;
    const b = hostPick.indices[i + 1]! * 3;
    const c = hostPick.indices[i + 2]! * 3;
    const x = (hostPick.positions[a]! + hostPick.positions[b]! + hostPick.positions[c]!) / 3;
    const y = (hostPick.positions[a + 1]! + hostPick.positions[b + 1]! + hostPick.positions[c + 1]!) / 3;
    const z = (hostPick.positions[a + 2]! + hostPick.positions[b + 2]! + hostPick.positions[c + 2]!) / 3;
    if (Math.abs(y - 18) <= 0.5 && x > -80 && x < 80 && z > -60 && z < 60) insideHole++;
  }
  assert.equal(insideHole, 0, 'pick triangles must not cover the cutout');
});

test('centred opening pick prefers the region handle over the host face', () => {
  let definition = newPartDefinition(fixtureId(1415), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: -500, y: 0, z: -400 },
    opposite: { x: 500, y: 0, z: 400 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const slab = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(slab.ok);
  definition = slab.definition;
  const top = geometryHandles(definition).find(h => Math.abs(h.axis.y - 1) < 1e-3)!;
  const hostFaceId = top.name.slice('face:'.length);
  // Opening centred on the top face so handle positions coincide.
  const imprint = imprintGeometryOutline(definition, {
    hostFaceId,
    points: [
      { x: -50, y: 18, z: -40 },
      { x: 50, y: 18, z: -40 },
      { x: 50, y: 18, z: 40 },
      { x: -50, y: 18, z: 40 },
    ],
  });
  assert.ok(imprint.ok);
  definition = imprint.definition;
  const handles = geometryHandles(definition);
  const centre = { x: 0, y: 18.5, z: 0 };
  const byProximity = handleForPick(handles, top.solid, 'front', centre);
  assert.equal(byProximity?.name, top.name, 'proximity alone grabs the host when centres coincide');
  const byFace = handleForGeometryFace(handles, top.solid, 'front', centre, imprint.key);
  assert.equal(byFace?.name, `face:${imprint.key}`, 'face id selects the opening region');
  const cut = pushPullGeometryFace(definition, byFace!, -18);
  assert.ok(cut.ok, cut.ok ? '' : cut.message);
  assert.ok((cut.definition.geometry!.faces.find(f => f.id === hostFaceId)?.holes.length ?? 0) >= 1);
});

test('geometry inference exposes edge midpoints of a body', () => {
  let definition = newPartDefinition(fixtureId(1417), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: 0, y: 0, z: 0 },
    opposite: { x: 200, y: 0, z: 100 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const slab = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(slab.ok);
  definition = slab.definition;
  const candidates = geometryInferenceCandidates(definition);
  assert.ok(candidates.edges.length >= 12, 'box has twelve edges');
  assert.ok(candidates.points.some(p => p.kind === 'midpoint'));
  const top = geometryHandles(definition).find(h => Math.abs(h.axis.y - 1) < 1e-3)!;
  const boundary = geometryFaceBoundaryCandidates(definition, top.name.slice('face:'.length));
  assert.equal(boundary.edges.length, 4);
  assert.ok(boundary.points.some(p => p.kind === 'midpoint' && Math.abs(p.point.x - 100) < 1e-3));
});

test('geometry body rotates about a midpoint pivot', () => {
  let definition = newPartDefinition(fixtureId(1419), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: 0, y: 0, z: 0 },
    opposite: { x: 200, y: 0, z: 100 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const slab = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(slab.ok);
  definition = slab.definition;
  const bodyId = definition.geometry!.bodies[0]!.id;
  const pivot = { x: 100, y: 0, z: 50 };
  const turned = rotateGeometrySelection(definition, [bodyId], { x: 0, y: 1, z: 0 }, 90, pivot);
  assert.ok(turned.ok, turned.ok ? '' : turned.message);
  const xs = turned.definition.geometry!.bodies[0]!.vertexIds.map(id =>
    turned.definition.geometry!.vertices.find(v => v.id === id)!.position.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 90, 'footprint swapped after 90° about Y');
  const moved = moveGeometrySelection(turned.definition, [bodyId], { x: 0, y: 10, z: 0 });
  assert.ok(moved.ok);
  const ys = moved.definition.geometry!.bodies[0]!.vertexIds.map(id =>
    moved.definition.geometry!.vertices.find(v => v.id === id)!.position.y);
  assert.ok(Math.min(...ys) >= 9.9);
});

test('Teilen splits a geometry body into two', () => {
  let definition = newPartDefinition(fixtureId(1418), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: 0, y: 0, z: 0 },
    opposite: { x: 400, y: 0, z: 200 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const slab = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(slab.ok);
  definition = slab.definition;
  const bodyId = definition.geometry!.bodies[0]!.id;
  const split = splitGeometryBodyAt(definition, bodyId, { x: 1, y: 0, z: 0 }, { x: 150, y: 9, z: 100 });
  assert.ok(split.ok, split.ok ? '' : split.message);
  assert.equal(split.definition.geometry!.bodies.length, 2);
});

test('open line across a body face splits it via the designer bridge', () => {
  let definition = newPartDefinition(fixtureId(1416), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: 0, y: 0, z: 0 },
    opposite: { x: 200, y: 0, z: 100 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const slab = pushPullGeometryFace(definition, geometryHandles(definition)[0]!, 18);
  assert.ok(slab.ok);
  definition = slab.definition;
  const top = geometryHandles(definition).find(h => Math.abs(h.axis.y - 1) < 1e-3)!;
  const hostFaceId = top.name.slice('face:'.length);
  const facesBefore = definition.geometry!.bodies[0]!.faceIds.length;
  const split = splitGeometryFaceByPolyline(definition, {
    hostFaceId,
    points: [
      { x: 100, y: 18, z: 0 },
      { x: 100, y: 18, z: 100 },
    ],
  });
  assert.ok(split.ok, split.ok ? '' : split.message);
  definition = split.definition;
  assert.equal(definition.geometry!.bodies[0]!.faceIds.length, facesBefore + 1);
  assert.equal(definition.geometry!.faces.some(f => f.id === hostFaceId), false);
});

test('geometry extrude preview draws a prism ghost for a loose face pull', () => {
  let definition = newPartDefinition(fixtureId(1411), []);
  const drawn = addGeometryRect(definition, {
    corner: { x: 0, y: 0, z: 0 },
    opposite: { x: 100, y: 0, z: 80 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(drawn.ok);
  definition = drawn.definition;
  const handle = geometryHandles(definition)[0]!;
  const loop = geometryFaceLoop(definition, handle)!;
  assert.equal(loop.length, 4);
  const ghost = geometryExtrudePreview(loop, handle.axis, 50);
  // Base, far, and one upright per corner.
  assert.equal(ghost.length, 6);
  assert.equal(geometryExtrudePreview(loop, handle.axis, 0.5).length, 0);
});


test('a circular region can be raised, recessed, or cut through according to signed travel', () => {
  const part = newPartDefinition(fixtureId(1460), []);
  const base = addGeometryRect(part, {
    corner: { x: -300, y: 0, z: -300 }, opposite: { x: 300, y: 0, z: 300 },
    u: { x: 1, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(base.ok);
  const slab = pushPullGeometryFace(base.definition, geometryHandles(base.definition)[0]!, 18);
  assert.ok(slab.ok);
  const top = geometryHandles(slab.definition).find(handle => handle.axis.y > 0.99)!;
  const circle = addGeometryOutline(slab.definition, {
    normal: { x: 0, y: 1, z: 0 }, hostFaceId: top.name.slice('face:'.length),
    points: Array.from({ length: 24 }, (_, i) => {
      const angle = i * Math.PI / 12;
      return { x: 100 * Math.cos(angle), y: 18, z: 100 * Math.sin(angle) };
    }),
  });
  assert.ok(circle.ok);
  const region = geometryHandles(circle.definition).find(handle => handle.name === `face:${circle.key}`)!;
  const pulled = pushPullGeometryFace(circle.definition, region, 50 * Math.sign(region.axis.y));
  assert.ok(pulled.ok, pulled.ok ? '' : pulled.message);
  assert.equal(pulled.definition.geometry!.bodies.length, 1);
  assert.equal(Math.max(...pulled.definition.geometry!.vertices.map(vertex => vertex.position.y)), 68);
  assert.ok(pulled.definition.geometry!.faces.some(face => face.origin.y === 68 && face.normal.y > 0.99));
  const underside = (definition: typeof part) => definition.geometry!.faces.find(face => face.normal.y < -0.99);
  assert.equal(underside(pulled.definition)?.holes.length, 0);

  const recessed = pushPullGeometryFace(circle.definition, region, -8);
  assert.ok(recessed.ok, recessed.ok ? '' : recessed.message);
  assert.ok(recessed.definition.geometry!.faces.some(face => face.origin.y === 10 && face.normal.y > 0.99));
  assert.equal(underside(recessed.definition)?.holes.length, 0);

  const cut = pushPullGeometryFace(circle.definition, region, -18);
  assert.ok(cut.ok, cut.ok ? '' : cut.message);
  assert.equal(underside(cut.definition)?.holes.length, 1);
});

test('geometry bodies and individual faces support full PBR/RAL finishes and round-trip through schema', () => {
  const part = newPartDefinition(fixtureId(1461), []);
  const rect = addGeometryRect(part, {
    corner: { x: 0, y: 0, z: 0 }, opposite: { x: 800, y: 0, z: 400 },
    u: { x: 1, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(rect.ok);
  const pulled = pushPullGeometryFace(rect.definition, geometryHandles(rect.definition)[0]!, 300);
  assert.ok(pulled.ok);
  const body = pulled.definition.geometry!.bodies[0]!;
  const topFace = pulled.definition.geometry!.faces.find(f => f.normal.y > 0.99)!;

  const bodyFinish = { kind: 'library' as const, ref: 'library:wood-oak-natural', scaleMm: 1000, rotationDeg: 90 as const };
  const topFinish = { kind: 'paint' as const, ral: '3000' };

  const withBodyFinish = setGeometryBodyFinish(pulled.definition, body.id, bodyFinish);
  assert.ok(withBodyFinish.ok);
  const withFaceFinish = setGeometryFaceFinish(withBodyFinish.definition, topFace.id, topFinish);
  assert.ok(withFaceFinish.ok);

  const parsed = partDefinitionSchema.parse(withFaceFinish.definition);
  assert.deepEqual(parsed.geometry!.bodies[0]!.finish, bodyFinish);
  assert.deepEqual(parsed.geometry!.faces.find(f => f.id === topFace.id)?.finish, topFinish);

  const resolved = resolvePart(parsed, {}, createPartContext({ materials: [] }));
  assert.ok(resolved.placementMesh);
  const built = buildAuthoredGeometry(resolved.placementMesh);
  assert.ok(built);
  assert.equal(built.slots.length, 6, 'all 6 faces of the prism have material slots');
  assert.equal(built.slots.filter(s => s.finish?.kind === 'library' && s.finish.ref === 'library:wood-oak-natural').length, 5);
  assert.equal(built.slots.filter(s => s.finish?.kind === 'paint' && s.finish.ral === '3000').length, 1);

  const cleared = setGeometryFaceFinish(parsed, topFace.id, undefined);
  assert.ok(cleared.ok);
  const resolvedCleared = resolvePart(cleared.definition, {}, createPartContext({ materials: [] }));
  assert.ok(resolvedCleared.placementMesh);
  const builtCleared = buildAuthoredGeometry(resolvedCleared.placementMesh);
  assert.ok(builtCleared);
  assert.equal(builtCleared.slots.length, 6);
  assert.equal(builtCleared.slots.filter(s => s.finish?.kind === 'library' && s.finish.ref === 'library:wood-oak-natural').length, 6);
});

test('applyPartPaint paints individual non-cube split faces, whole bodies, and parametric sides (plus erase)', () => {
  // 1. Editable geometry with a split face (7 faces, not a 6-face cube!)
  const base = addGeometryRect(newPartDefinition(fixtureId(1462), []), {
    corner: { x: 0, y: 0, z: 0 }, opposite: { x: 1000, y: 0, z: 500 },
    u: { x: 1, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 },
  });
  assert.ok(base.ok);
  const prism = pushPullGeometryFace(base.definition, geometryHandles(base.definition)[0]!, 300);
  assert.ok(prism.ok);
  const topFace = prism.definition.geometry!.faces.find(f => f.normal.y > 0.99)!;
  const split = splitGeometryFaceByPolyline(prism.definition, {
    hostFaceId: topFace.id,
    points: [
      { x: 500, y: 300, z: 0 },
      { x: 500, y: 300, z: 500 },
    ],
  });
  assert.ok(split.ok);
  assert.equal(split.definition.geometry!.faces.length, 7, 'split top yields a 7-face body');

  const bodyId = split.definition.geometry!.bodies[0]!.id;
  const topHalves = split.definition.geometry!.faces.filter(f => f.normal.y > 0.99);
  assert.equal(topHalves.length, 2);

  const red = { kind: 'paint' as const, ral: '3000' };
  const oak = { kind: 'library' as const, ref: 'library:wood-oak-natural' };

  // Paint only one half of the split top face
  const paintedHalf = applyPartPaint(split.definition, { bodyKey: bodyId, faceId: topHalves[0]!.id }, red);
  assert.ok(paintedHalf.ok);
  assert.deepEqual(paintedHalf.definition.geometry!.faces.find(f => f.id === topHalves[0]!.id)?.finish, red);
  assert.equal(paintedHalf.definition.geometry!.faces.find(f => f.id === topHalves[1]!.id)?.finish, undefined);

  // Shift+Click whole-body paint sets body finish and clears per-face overrides
  const paintedBody = applyPartPaint(paintedHalf.definition, { bodyKey: bodyId, faceId: topHalves[0]!.id, wholeBody: true }, oak);
  assert.ok(paintedBody.ok);
  assert.deepEqual(paintedBody.definition.geometry!.bodies[0]!.finish, oak);
  assert.equal(paintedBody.definition.geometry!.faces.some(f => f.finish !== undefined), false);

  // 2. Parametric sheet body: single side paint, erase, and whole-body paint
  const sheetPart = {
    ...newPartDefinition(fixtureId(1463), []),
    geometry: undefined,
    bodies: [{
      kind: 'sheet' as const,
      key: 'platte',
      material: 'birch-12',
      plane: 'xy' as const,
      thickness: 12,
      outline: { shape: 'circle' as const, cx: 0, cy: 0, r: 400 },
      at: [0, 0, 0] as [number, number, number],
    }],
  };
  const paintedFront = applyPartPaint(sheetPart, { bodyKey: 'platte', side: 'front' }, red);
  assert.ok(paintedFront.ok);
  assert.deepEqual(paintedFront.definition.bodies[0]!.faceFinishes, { front: red });

  const erasedFront = applyPartPaint(paintedFront.definition, { bodyKey: 'platte', side: 'front' }, undefined);
  assert.ok(erasedFront.ok);
  assert.equal(erasedFront.definition.bodies[0]!.faceFinishes, undefined);

  const paintedWholeSheet = applyPartPaint(paintedFront.definition, { bodyKey: 'platte', side: 'front', wholeBody: true }, oak);
  assert.ok(paintedWholeSheet.ok);
  assert.deepEqual(paintedWholeSheet.definition.bodies[0]!.finish, oak);
  assert.equal(paintedWholeSheet.definition.bodies[0]!.faceFinishes, undefined);
});
