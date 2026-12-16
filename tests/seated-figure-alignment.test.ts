import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAIR_ROW_PITCH_MM } from '../src/shared/audienceSeating.js';
import { buildMannequinGeometry } from '../src/shared/parts/starter/mannequinGeometry.js';
import { EXAMPLE_CHAIR_DEPTH, EXAMPLE_CHAIR_HEIGHT, EXAMPLE_CHAIR_WIDTH } from '../src/shared/placeholders.js';
import {
  chairGeometryMetrics,
  computeSeatedFigurePlacement,
  extractSeatedFigureProfile,
} from '../src/shared/seatedFigureAlignment.js';

const KINDS = [
  { kind: 'male' as const, heightMm: 1800 },
  { kind: 'female' as const, heightMm: 1680 },
];

const CHAIR_SIZES = [
  { w: EXAMPLE_CHAIR_WIDTH, d: EXAMPLE_CHAIR_DEPTH, h: EXAMPLE_CHAIR_HEIGHT },
  { w: 480, d: 500, h: 820 },
  { w: 430, d: 440, h: 860 },
];

const JITTER_EXTREMES = [
  { x: 0, z: 0, yaw: 0, scale: 0 },
  { x: 1, z: 0, yaw: 1, scale: 1 },
  { x: 0.5, z: 0.5, yaw: 0.5, scale: 0.5 },
  { x: 0, z: 1, yaw: 1, scale: 0 },
  { x: 1, z: 1, yaw: 0, scale: 1 },
];

test('seated mannequins stay strictly in front of the chair backrest and rest on the seat cushion', () => {
  for (const { kind, heightMm } of KINDS) {
    const doc = buildMannequinGeometry({ kind, pose: 'sitting', heightMm });
    const profile = extractSeatedFigureProfile(doc);

    for (const size of CHAIR_SIZES) {
      const chair = chairGeometryMetrics(size.w, size.d, size.h);
      for (const jitter of JITTER_EXTREMES) {
        const placement = computeSeatedFigurePlacement(chair, profile, jitter);
        const sinYaw = Math.sin(placement.yaw);
        const cosYaw = Math.cos(placement.yaw);

        let minFootY = Infinity;
        let minSeatZoneY = Infinity;
        let maxKneeZ = -Infinity;

        for (const v of doc.vertices) {
          const p = v.position;
          const cy = placement.dy + p.y * placement.scale;
          const cz = placement.dz + (-p.x * sinYaw + p.z * cosYaw) * placement.scale;

          if (cy < minFootY) minFootY = cy;
          if (p.z > -150 && p.y > 300 && cy < minSeatZoneY) minSeatZoneY = cy;
          if (cz > maxKneeZ) maxKneeZ = cz;

          // Every vertex in the backrest height band must clear the backrest pad front face.
          if (cy >= chair.seatH && cy <= chair.h + 40) {
            const padFrontZ = chair.backrestFrontZAtY(cy);
            assert.ok(
              cz >= padFrontZ + 7.5,
              `${kind} clipped backrest at y=${cy.toFixed(1)} (z=${cz.toFixed(1)} < padFrontZ=${padFrontZ.toFixed(1)})`,
            );
          }
        }

        // Feet never sink below the floor.
        assert.ok(minFootY >= -0.5, `${kind} feet sank below floor: ${minFootY}`);
        // Seated pelvis/thighs rest on top of the seat pad rather than sinking inside it.
        assert.ok(
          minSeatZoneY >= chair.seatTopY - 1,
          `${kind} sank into seat cushion: ${minSeatZoneY.toFixed(1)} < ${chair.seatTopY.toFixed(1)}`,
        );
        // Knees do not reach the backrest of the chair in the next row.
        const nextRowBackZ = CHAIR_ROW_PITCH_MM - chair.d * 0.37;
        assert.ok(
          maxKneeZ < nextRowBackZ,
          `${kind} knees reached next row: ${maxKneeZ.toFixed(1)} >= ${nextRowBackZ.toFixed(1)}`,
        );
      }
    }
  }
});
