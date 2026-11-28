import assert from 'node:assert/strict';
import test from 'node:test';
import { newPartDefinition } from '../src/client/designer/draft.js';
import { createPartContext } from '../src/shared/parts/definition.js';
import {
  addGeometryRect, geometryDrawableCount, geometryExtrudePreview, geometryFaceLoop, geometryHandles,
  imprintGeometryOutline, pushPullGeometryFace, setGeometryBodyMaterial, usesEditableGeometry,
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

  const cut = pushPullGeometryFace(definition, regionHandle, 18);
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
