import { useMemo } from 'react';
import type { Material } from 'three';
import { layoutChairGrid } from '../../shared/audienceSeating.js';
import type { PlaceholderSolid } from '../../shared/placeholders.js';
import { UNIT_BOX, UNIT_SPHERE } from '../stage/geometryCache.js';
import { placeMatrix, primitiveInstance, type StageInstance } from '../stage/instancing.js';
import type { FlatMaterialSpec } from '../stage/surfaceMaterials.js';
import { useElementInstances, useFlatMaterials } from './stageMaterialHooks.js';

const MATERIALS = {
  table: { color: '#7d8f6c' },
  chair: { color: '#d7b07a' },       // Buche Formholz (natur) shell
  chairPad: { color: '#1d2d44' },    // Stuhlpolster (dunkelblau)
  chairLeg: { color: '#c8cdd2', roughness: 0.35, metalness: 0.65 }, // Chromrohrgestell
  person: { color: '#c4a574' }, speaker: { color: '#6a7d92' }, box: { color: '#a09070' },
  figure: { color: '#d8c5a8' }, figureAccent: { color: '#6c8396' }, figureJoint: { color: '#9e8364' },
} as const satisfies Record<string, FlatMaterialSpec>;

const SOLID = { cast: true, receive: true }, CAST = { cast: true };

function chairInstances(item: PlaceholderSolid, materials: Record<keyof typeof MATERIALS, Material>): StageInstance[] {
  const grid = layoutChairGrid(item.size.x, item.size.z);
  const w = grid.chairWidth, h = item.size.y, d = grid.chairDepth;
  const seatH = h * 0.54;
  const shellT = Math.max(10, h * 0.015);
  const padT = Math.max(14, h * 0.022);
  const backH = h - seatH;
  const leg = Math.max(14, Math.min(w, d) * 0.042);
  const blockBase = placeMatrix(undefined, [item.center.x, item.center.y - h / 2, item.center.z], [1, 1, 1], [0, item.rotationY, 0]);
  const parts: StageInstance[] = [];
  for (const seat of grid.chairs) {
    const base = placeMatrix(blockBase, [seat.x, 0, seat.y]);
    parts.push(
      // Moulded blonde beech plywood L-shell (seat pan, waterfall front lip, slightly reclined backrest).
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH - shellT / 2, d * 0.02], [w * 0.94, shellT, d * 0.72]), materials.chair, SOLID),
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH - shellT * 1.4, d * 0.38], [w * 0.94, shellT * 1.4, shellT * 1.8], [0.45, 0, 0]), materials.chair, SOLID),
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH + backH * 0.5, -d * 0.37], [w * 0.94, backH, shellT], [-0.15, 0, 0]), materials.chair, SOLID),
      // Inset deep navy-blue upholstered seat and backrest pads (blonde wood rim visible around edges).
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH + padT / 2, d * 0.04], [w * 0.85, padT, d * 0.62]), materials.chairPad, SOLID),
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH + backH * 0.52, -d * 0.37 + shellT * 0.9], [w * 0.85, backH * 0.82, padT], [-0.15, 0, 0]), materials.chairPad, SOLID),
      // Slender splayed chrome tubular legs + under-seat side rails.
      ...([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([sx, sz]) =>
        primitiveInstance(
          UNIT_BOX,
          placeMatrix(base, [sx * (w * 0.43), (seatH - shellT) / 2, sz * (d * 0.36)], [leg, seatH - shellT, leg], [sz * -0.14, 0, sx * 0.06]),
          materials.chairLeg,
          CAST,
        )),
      ...([-1, 1] as const).map(sx =>
        primitiveInstance(UNIT_BOX, placeMatrix(base, [sx * (w * 0.40), seatH - shellT * 2.2, 0], [leg, leg, d * 0.64]), materials.chairLeg, CAST)),
    );
    if (item.seatedFigure) {
      const figure = placeMatrix(base, [0, seatH + padT, d * 0.02]);
      const head = Math.min(w, d) * 0.14;
      parts.push(
        primitiveInstance(UNIT_BOX, placeMatrix(figure, [0, h * 0.24, -d * 0.08], [w * 0.46, h * 0.34, d * 0.28], [-0.08, 0, 0]), materials.figureAccent, CAST),
        primitiveInstance(UNIT_SPHERE, placeMatrix(figure, [0, h * 0.52, -d * 0.09], [head, head * 1.15, head * 1.05]), materials.figure, CAST),
        primitiveInstance(UNIT_BOX, placeMatrix(figure, [0, h * 0.07, d * 0.14], [w * 0.40, h * 0.13, d * 0.42]), materials.figure, CAST),
        primitiveInstance(UNIT_BOX, placeMatrix(figure, [0, -seatH * 0.44, d * 0.34], [w * 0.34, seatH * 0.85, d * 0.18]), materials.figure, CAST),
      );
    }
  }
  return parts;
}

/** One placeholder solid in millimetres. Equal parts of all placeholders share one draw call. */
export function StagePlaceholder({ item }: { item: PlaceholderSolid }) {
  const materials = useFlatMaterials(MATERIALS);
  const instances = useMemo(() => item.kind === 'chair'
    ? chairInstances(item, materials)
    : [primitiveInstance(UNIT_BOX,
      placeMatrix(undefined, [item.center.x, item.center.y, item.center.z], [item.size.x, item.size.y, item.size.z], [0, item.rotationY, 0]),
      materials[item.kind], SOLID)], [item, materials]);
  useElementInstances(instances);
  return null;
}
