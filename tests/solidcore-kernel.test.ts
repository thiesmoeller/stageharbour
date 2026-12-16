import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSolidcoreKernel } from '../src/client/kernel/solidcore.js';
import {
  addCurvedWallWithKernel,
  drawClosedOutline,
  drawOnFace,
  emptyGeometryDocument,
  extrudeFace,
  geometryDocumentSchema,
  placementOf,
  pushPullFaceWithKernel,
  pushPullRegion,
  pushPullRegionWithKernel,
  splitGeometryBodyWithKernel,
} from '../src/shared/parts/modelGeometry/index.js';

describe('Solidcore WASM kernel (pinned upstream)', () => {
  const kernel = createSolidcoreKernel();

  it('reports pinned upstream solidcore revision', async () => {
    const info = await kernel.info();
    assert.equal(info.name, 'solidcore');
    assert.equal(info.rev, '2672f47adae568fcfa22ab9efd653f849ac5dd37');
  });

  it('ADR 0014: tapered panel with through-opening, blind recess, and edge-meeting notch', async () => {
    // Tapered plywood panel: 1200mm bottom, 1000mm top, 2400mm tall, 20mm thick.
    const panel = await kernel.extrudeRegion({
      plane: { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 0, 1] },
      regions: [{ points: [[0, 0], [1200, 0], [1100, 2400], [100, 2400]] }],
      start: 0,
      end: 20,
      tessellate: false,
    });
    assert.equal(panel.ok, true, panel.error);
    assert.ok(panel.record);
    const panelVol = ((1200 + 1000) / 2) * 2400 * 20;
    assert.ok(Math.abs((panel.volume ?? 0) - panelVol) < 10, `expected ${panelVol}, got ${panel.volume}`);

    // 1. Through-opening: 400 x 600 window
    const throughCutter = await kernel.extrudeRegion({
      plane: { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 0, 1] },
      regions: [{ points: [[400, 1000], [800, 1000], [800, 1600], [400, 1600]] }],
      start: -10,
      end: 30,
    });
    assert.equal(throughCutter.ok, true, throughCutter.error);
    const afterThrough = await kernel.booleanOp({
      op: 'subtract',
      a: panel.record!,
      b: throughCutter.record!,
    });
    assert.equal(afterThrough.ok, true, afterThrough.error);
    const vol1 = panelVol - 400 * 600 * 20;
    assert.ok(Math.abs((afterThrough.volume ?? 0) - vol1) < 20, `expected ${vol1}, got ${afterThrough.volume}`);

    // 2. Blind recess: 300 x 300 x 10mm deep on the front face
    const blindCutter = await kernel.extrudeRegion({
      plane: { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 0, 1] },
      regions: [{ points: [[450, 300], [750, 300], [750, 600], [450, 600]] }],
      start: 10,
      end: 30,
    });
    assert.equal(blindCutter.ok, true, blindCutter.error);
    const afterBlind = await kernel.booleanOp({
      op: 'subtract',
      a: afterThrough.record!,
      b: blindCutter.record!,
    });
    assert.equal(afterBlind.ok, true, afterBlind.error);
    const vol2 = vol1 - 300 * 300 * 10;
    assert.ok(Math.abs((afterBlind.volume ?? 0) - vol2) < 20, `expected ${vol2}, got ${afterBlind.volume}`);

    // 3. Opening meeting the bottom outer edge (door/cable notch: 200 x 150 at bottom edge)
    const notchCutter = await kernel.extrudeRegion({
      plane: { origin: [0, 0, 0], x_dir: [1, 0, 0], y_dir: [0, 0, 1] },
      regions: [{ points: [[150, -50], [350, -50], [350, 150], [150, 150]] }],
      start: -10,
      end: 30,
    });
    assert.equal(notchCutter.ok, true, notchCutter.error);
    const finalPanel = await kernel.booleanOp({
      op: 'subtract',
      a: afterBlind.record!,
      b: notchCutter.record!,
      tessellate: true,
    });
    assert.equal(finalPanel.ok, true, finalPanel.error);
    const vol3 = vol2 - 200 * 150 * 20;
    assert.ok(Math.abs((finalPanel.volume ?? 0) - vol3) < 20, `expected ${vol3}, got ${finalPanel.volume}`);
    assert.ok((finalPanel.mesh?.triangles.length ?? 0) > 0);
    assert.equal(finalPanel.mesh?.tri_face.length, finalPanel.mesh?.triangles.length);
  });

  it('GeometryDocument bridge: pushPullRegionWithKernel cuts edge-meeting notch that planar-edit refuses', async () => {
    const floor = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 } };
    const drawn = drawClosedOutline(emptyGeometryDocument(), {
      plane: floor,
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 1000, y: 0, z: 0 },
        { x: 1000, y: 0, z: 600 },
        { x: 0, y: 0, z: 600 },
      ],
    });
    assert.equal(drawn.ok, true);
    const extruded = extrudeFace(drawn.document, drawn.faceId!, 100);
    assert.equal(extruded.ok, true);

    const topFace = extruded.document.faces.find(f => f.role === 'face' && f.normal.y > 0.9);
    assert.ok(topFace);

    // Region touching the outer edge z = 0 (a notch!)
    const imprinted = drawOnFace(extruded.document, topFace.id, [
      { x: 300, y: 100, z: 0 },
      { x: 700, y: 100, z: 0 },
      { x: 700, y: 100, z: 200 },
      { x: 300, y: 100, z: 200 },
    ]);
    assert.equal(imprinted.ok, true);

    // Confirm planar-edit refuses the edge-touching through-cut...
    const planarAttempt = pushPullRegion(imprinted.document, imprinted.regionId, -100);
    assert.equal(planarAttempt.ok, false);

    // ...and Solidcore succeeds cleanly and returns a valid GeometryDocument!
    const kernelAttempt = await pushPullRegionWithKernel(imprinted.document, imprinted.regionId, -100, kernel);
    assert.equal(kernelAttempt.ok, true, kernelAttempt.ok ? '' : kernelAttempt.message);
    assert.equal(kernelAttempt.kind, 'through');
    assert.equal(kernelAttempt.document.bodies.length, 1);
    assert.equal(kernelAttempt.document.bodies[0]!.faceIds.length, 10);

    const placement = placementOf(kernelAttempt.document);
    assert.ok(placement.triangleCount > 0);
  });

  it('ADR 0016: buildCurvedWall builds a 120° Hallenschale wall with door (lintel) and window (sill + lintel)', async () => {
    const res = await kernel.buildCurvedWall({
      center: [5000, 7000],
      radius: 3500,
      start_deg: -60,
      end_deg: 60,
      thickness: 200,
      height: 4000,
      elevation: 0,
      openings: [
        { start_deg: -20, end_deg: -5, sill: 0, head: 2200 },
        { start_deg: 10, end_deg: 25, sill: 1000, head: 2200 },
      ],
      tessellate: true,
    });
    assert.equal(res.ok, true, res.error);
    assert.ok(res.record);
    assert.ok((res.volume ?? 0) > 0);
    assert.ok((res.mesh?.triangles.length ?? 0) > 40);
  });

  it('GeometryDocument bridge: splitGeometryBodyWithKernel splits a notched body into two valid bodies', async () => {
    const floor = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 } };
    const drawn = drawClosedOutline(emptyGeometryDocument(), {
      plane: floor,
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 1000, y: 0, z: 0 },
        { x: 1000, y: 0, z: 600 },
        { x: 0, y: 0, z: 600 },
      ],
    });
    assert.equal(drawn.ok, true);
    const extruded = extrudeFace(drawn.document, drawn.faceId!, 100);
    assert.equal(extruded.ok, true);
    const topFace = extruded.document.faces.find(f => f.role === 'face' && f.normal.y > 0.9);
    assert.ok(topFace);

    const imprinted = drawOnFace(extruded.document, topFace.id, [
      { x: 300, y: 100, z: 0 },
      { x: 700, y: 100, z: 0 },
      { x: 700, y: 100, z: 200 },
      { x: 300, y: 100, z: 200 },
    ]);
    assert.equal(imprinted.ok, true);
    const notched = await pushPullRegionWithKernel(imprinted.document, imprinted.regionId, -100, kernel);
    assert.equal(notched.ok, true);

    const bodyId = notched.document.bodies[0]!.id;
    const split = await splitGeometryBodyWithKernel(
      notched.document,
      bodyId,
      { x: 1, y: 0, z: 0 },
      { x: 500, y: 0, z: 0 },
      kernel,
    );
    assert.equal(split.ok, true, split.ok ? '' : split.message);
    assert.equal(split.document.bodies.length, 2);
    assert.equal(geometryDocumentSchema.safeParse(split.document).success, true);
    const placement = placementOf(split.document);
    assert.ok(placement.triangleCount > 0);
  });

  it('GeometryDocument bridge: pushPullFaceWithKernel extrudes a loose face and offsets a body face', async () => {
    const floor = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 } };
    const drawn = drawClosedOutline(emptyGeometryDocument(), {
      plane: floor,
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 500, y: 0, z: 0 },
        { x: 500, y: 0, z: 400 },
        { x: 0, y: 0, z: 400 },
      ],
    });
    assert.equal(drawn.ok, true);

    const extruded = await pushPullFaceWithKernel(drawn.document, drawn.faceId!, 120, kernel);
    assert.equal(extruded.ok, true, extruded.ok ? '' : extruded.message);
    assert.equal(extruded.document.bodies.length, 1);

    const topFace = extruded.document.faces.find(f => f.role === 'face' && f.normal.y > 0.9);
    assert.ok(topFace);
    const grown = await pushPullFaceWithKernel(extruded.document, topFace.id, 80, kernel);
    assert.equal(grown.ok, true, grown.ok ? '' : grown.message);
    assert.equal(grown.document.bodies.length, 1);
    const maxY = Math.max(...grown.document.vertices.map(v => v.position.y));
    assert.ok(Math.abs(maxY - 200) < 1e-2, `expected top at y=200, got ${maxY}`);
  });

  it('GeometryDocument bridge: addCurvedWallWithKernel returns a schema-valid body with placement', async () => {
    const built = await addCurvedWallWithKernel(emptyGeometryDocument(), {
      center: { x: 5000, y: 7000 },
      radius: 3500,
      startDeg: -60,
      endDeg: 60,
      thickness: 200,
      height: 4000,
      openings: [{ start_deg: -8, end_deg: 8, sill: 0, head: 2200 }],
    }, kernel);
    assert.equal(built.ok, true, built.ok ? '' : built.message);
    assert.equal(built.document.bodies.length, 1);
    const parsed = geometryDocumentSchema.safeParse(built.document);
    assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 5)));
    const placement = placementOf(built.document);
    assert.ok(placement.triangleCount > 40);
  });

  it('intersecting through-cuts (top-bottom + smaller front-back) leave a clean hollow intersection', async () => {
    // 1. Create a 1000 x 1000 x 1000 box.
    const drawn = drawClosedOutline(emptyGeometryDocument(), {
      plane: {
        origin: { x: 0, y: 0, z: 0 },
        normal: { x: 0, y: 1, z: 0 },
        u: { x: 1, y: 0, z: 0 },
      },
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 1000, y: 0, z: 0 },
        { x: 1000, y: 0, z: 1000 },
        { x: 0, y: 0, z: 1000 },
      ],
    });
    assert.equal(drawn.ok, true);
    const extruded = await pushPullFaceWithKernel(drawn.document, drawn.faceId!, 1000, kernel);
    assert.equal(extruded.ok, true);

    // 2. Cut a top-to-bottom channel [200..800] x [200..800].
    const topFace = extruded.document.faces.find(f => f.role === 'face' && f.normal.y > 0.9);
    assert.ok(topFace);
    const topImprint = drawOnFace(extruded.document, topFace.id, [
      { x: 200, y: 1000, z: 200 },
      { x: 800, y: 1000, z: 200 },
      { x: 800, y: 1000, z: 800 },
      { x: 200, y: 1000, z: 800 },
    ]);
    assert.equal(topImprint.ok, true);
    const afterTop = pushPullRegion(topImprint.document, topImprint.regionId, -1000);
    assert.equal(afterTop.ok, true);

    // 3. Draw a smaller rectangle on the front face (z = 1000) and push through.
    const frontFace = afterTop.document.faces.find(
      f => f.role === 'face' && Math.abs(f.normal.z - 1) < 1e-3 && Math.abs(f.origin.z - 1000) < 1e-2,
    );
    assert.ok(frontFace, 'expected outer front face at z = 1000');
    const frontImprint = drawOnFace(afterTop.document, frontFace.id, [
      { x: 350, y: 350, z: 1000 },
      { x: 650, y: 350, z: 1000 },
      { x: 650, y: 650, z: 1000 },
      { x: 350, y: 650, z: 1000 },
    ]);
    assert.equal(frontImprint.ok, true);

    // Planar edit MUST refuse so ModelCanvas delegates to Solidcore CSG.
    const planarAttempt = pushPullRegion(frontImprint.document, frontImprint.regionId, -1000);
    assert.equal(planarAttempt.ok, false);

    // Solidcore boolean subtraction produces a hollow box with intersecting channels.
    const kernelAttempt = await pushPullRegionWithKernel(
      frontImprint.document,
      frontImprint.regionId,
      -1000,
      kernel,
    );
    assert.equal(kernelAttempt.ok, true, kernelAttempt.ok ? '' : kernelAttempt.message);
    assert.equal(kernelAttempt.kind, 'through');

    // Verify NO face lies inside the central intersection void (200..800, 350..650, 200..800).
    const doc = kernelAttempt.document;
    for (const f of doc.faces) {
      if (f.role !== 'face') continue;
      const pts = f.outer.edgeIds.map((eid, i) => {
        const edge = doc.edges.find(e => e.id === eid)!;
        const vid = f.outer.reversed[i] ? edge.vertexIds[1] : edge.vertexIds[0];
        return doc.vertices.find(v => v.id === vid)!.position;
      });
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      const cz = pts.reduce((s, p) => s + p.z, 0) / pts.length;
      const strictlyInVoid = cx > 201 && cx < 799 && cy > 351 && cy < 649 && cz > 201 && cz < 799;
      assert.equal(strictlyInVoid, false, `unexpected interior face inside intersection at (${cx}, ${cy}, ${cz})`);
    }
    const placement = placementOf(doc);
    assert.ok(placement.triangleCount > 24);
  });
});
