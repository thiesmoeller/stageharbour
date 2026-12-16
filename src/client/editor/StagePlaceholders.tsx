import { useMemo } from 'react';
import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute, type Material } from 'three';
import { layoutChairGrid } from '../../shared/audienceSeating.js';
import type { GeometryDocument } from '../../shared/parts/modelGeometry/document.js';
import { placementOf } from '../../shared/parts/modelGeometry/placement.js';
import { buildMannequinGeometry } from '../../shared/parts/starter/mannequinGeometry.js';
import type { PlaceholderSolid } from '../../shared/placeholders.js';
import {
  chairGeometryMetrics,
  computeSeatedFigurePlacement,
  extractSeatedFigureProfile,
  type SeatedFigureProfile,
} from '../../shared/seatedFigureAlignment.js';
import { UNIT_BOX, geometryKey } from '../stage/geometryCache.js';
import { placeMatrix, primitiveInstance, type StageInstance } from '../stage/instancing.js';
import type { FlatMaterialSpec } from '../stage/surfaceMaterials.js';
import { useElementInstances, useFlatMaterials } from './stageMaterialHooks.js';

const MATERIALS = {
  table: { color: '#7d8f6c' },
  chair: { color: '#d7b07a' },       // Buche Formholz (natur) shell
  chairPad: { color: '#1d2d44' },    // Stuhlpolster (dunkelblau)
  chairLeg: { color: '#c8cdd2', roughness: 0.35, metalness: 0.65 }, // Chromrohrgestell
  person: { color: '#c4a574' }, speaker: { color: '#6a7d92' }, box: { color: '#a09070' },
  figureBody: { color: '#d8c5a8', roughness: 0.72 },
  figureJoint: { color: '#9e8364', roughness: 0.65 },
  figureAccentMale: { color: '#5b768f', roughness: 0.78 },
  figureAccentFemale: { color: '#8f626e', roughness: 0.78 },
} as const satisfies Record<string, FlatMaterialSpec>;

const SOLID = { cast: true, receive: true }, CAST = { cast: true };

type SeatedKind = 'male' | 'female';
type MaterialSlot = 'figureBody' | 'figureJoint' | 'figureAccentMale' | 'figureAccentFemale';

function geometryForMaterial(doc: GeometryDocument, materialKey: string): BufferGeometry {
  const subset: GeometryDocument = { ...doc, bodies: doc.bodies.filter(body => body.material === materialKey) };
  const place = placementOf(subset);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(place.mesh.positions, 3));
  geo.setIndex(new Uint32BufferAttribute(new Uint32Array(place.mesh.indices), 1));
  geo.computeVertexNormals();
  return geo;
}

function seatedMannequinEntry(kind: SeatedKind) {
  let cachedDoc: GeometryDocument | undefined;
  let cachedProfile: SeatedFigureProfile | undefined;
  const doc = () => (cachedDoc ??= buildMannequinGeometry({ kind, pose: 'sitting', heightMm: kind === 'male' ? 1800 : 1680 }));
  const profile = () => (cachedProfile ??= extractSeatedFigureProfile(doc()));
  const accentKey = kind === 'male' ? 'figur-akzent-m' : 'figur-akzent-w';
  const accentSlot: MaterialSlot = kind === 'male' ? 'figureAccentMale' : 'figureAccentFemale';
  const parts = [
    {
      slot: 'figureBody' as MaterialSlot,
      shape: { key: geometryKey('venue-mannequin-seated', kind, 'body'), build: () => geometryForMaterial(doc(), 'figur-koerper') },
    },
    {
      slot: 'figureJoint' as MaterialSlot,
      shape: { key: geometryKey('venue-mannequin-seated', kind, 'joint'), build: () => geometryForMaterial(doc(), 'figur-gelenk') },
    },
    {
      slot: accentSlot,
      shape: { key: geometryKey('venue-mannequin-seated', kind, 'accent'), build: () => geometryForMaterial(doc(), accentKey) },
    },
  ] as const;
  return { parts, profile };
}

const SEATED_MANNEQUINS = {
  male: seatedMannequinEntry('male'),
  female: seatedMannequinEntry('female'),
} as const;

/** Deterministic pseudo-random unit floats in [0, 1) from chair block ID and seat index. */
function seatRandom(id: string, index: number, salt: number): number {
  let h = 2166136261 ^ index ^ (salt * 16777619);
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function chairInstances(item: PlaceholderSolid, materials: Record<keyof typeof MATERIALS, Material>): StageInstance[] {
  const grid = layoutChairGrid(item.size.x, item.size.z);
  const chair = chairGeometryMetrics(grid.chairWidth, grid.chairDepth, item.size.y);
  const { w, h, d, seatH, shellT, padT, backH, backTiltRad } = chair;
  const leg = Math.max(14, Math.min(w, d) * 0.042);
  const blockBase = placeMatrix(undefined, [item.center.x, item.center.y - h / 2, item.center.z], [1, 1, 1], [0, item.rotationY, 0]);
  const parts: StageInstance[] = [];
  for (let seatIndex = 0; seatIndex < grid.chairs.length; seatIndex++) {
    const seat = grid.chairs[seatIndex]!;
    const base = placeMatrix(blockBase, [seat.x, 0, seat.y]);
    parts.push(
      // Moulded blonde beech plywood L-shell (seat pan, waterfall front lip, slightly reclined backrest).
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH - shellT / 2, d * 0.02], [w * 0.94, shellT, d * 0.72]), materials.chair, SOLID),
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH - shellT * 1.4, d * 0.38], [w * 0.94, shellT * 1.4, shellT * 1.8], [0.45, 0, 0]), materials.chair, SOLID),
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH + backH * 0.5, -d * 0.37], [w * 0.94, backH, shellT], [-backTiltRad, 0, 0]), materials.chair, SOLID),
      // Inset deep navy-blue upholstered seat and backrest pads (blonde wood rim visible around edges).
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH + padT / 2, d * 0.04], [w * 0.85, padT, d * 0.62]), materials.chairPad, SOLID),
      primitiveInstance(UNIT_BOX, placeMatrix(base, [0, seatH + backH * 0.52, -d * 0.37 + shellT * 0.9], [w * 0.85, backH * 0.82, padT], [-backTiltRad, 0, 0]), materials.chairPad, SOLID),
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
      const kind: SeatedKind = seatRandom(item.id, seatIndex, 1) < 0.5 ? 'male' : 'female';
      const entry = SEATED_MANNEQUINS[kind];
      const placement = computeSeatedFigurePlacement(chair, entry.profile(), {
        x: seatRandom(item.id, seatIndex, 2),
        z: seatRandom(item.id, seatIndex, 3),
        yaw: seatRandom(item.id, seatIndex, 4),
        scale: seatRandom(item.id, seatIndex, 5),
      });
      const figureMatrix = placeMatrix(
        base,
        [placement.dx, placement.dy, placement.dz],
        [placement.scale, placement.scale, placement.scale],
        [0, placement.yaw, 0],
      );
      for (const part of entry.parts) {
        parts.push(primitiveInstance(part.shape, figureMatrix, materials[part.slot], CAST));
      }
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
