import { useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { Euler, Matrix4, MeshLambertMaterial, MeshStandardMaterial, Quaternion, Vector3, type BufferGeometry, type Material } from 'three';
import type { LayoutObject } from '../../shared/layout.js';
import type { ResolvedLayoutObject } from '../../shared/layoutObjects.js';
import { buildPartGeometry, placementMatrix } from '../../shared/parts/geometry.js';
import { STARTER_PART_IDS } from '../../shared/parts/starter/index.js';
import { scenePushPullKind } from '../../shared/sceneResize.js';
import { layoutStageDeckModules } from '../../shared/stageDeck.js';
import type { SurfaceFinish } from '../../shared/surfaces.js';
import { UNIT_PLANE } from '../stage/geometryCache.js';
import type { StageInstance } from '../stage/instancing.js';
import { stageMaterials } from '../stage/stageAssets.js';
import { useStageInstances, type StageInstanceOwner } from '../stage/StageInstances.js';
import { WorkspaceMesh } from '../stage/WorkspaceMesh.js';
import { StageInteraction } from './StageElements.js';
import { useStageDisplay } from './stageMaterialHooks.js';
import { useSurfaceRegistry } from './SurfaceRegistryContext.js';

const FALLBACK_COLOR = '#c9cfd2';
const SELECTED_EMISSIVE = '#b67c35';
const PAINT_HOVER_EMISSIVE = '#286a62';
const seamMaterial = new MeshStandardMaterial({
  color: '#d7e0cc', roughness: 0.55, metalness: 0.08,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
});

function resolveSlotFinish(
  finishes: LayoutObject['finishes'],
  face: string | undefined,
  band: 'lower' | 'upper' | undefined,
): SurfaceFinish | undefined {
  if (!finishes || !face) return undefined;
  const entry = finishes[face];
  if (!entry) return undefined;
  if ('kind' in entry) return entry;
  if (band === 'lower') return entry.lower;
  if (band === 'upper') return entry.upper;
  return entry.full ?? entry.lower ?? entry.upper;
}

function extractFaceSplits(finishes: LayoutObject['finishes']): Record<string, number> | undefined {
  if (!finishes) return undefined;
  let splits: Record<string, number> | undefined;
  for (const [face, entry] of Object.entries(finishes)) {
    if (entry && !('kind' in entry) && entry.splitMm !== undefined && entry.splitMm > 0) {
      (splits ??= {})[face] = entry.splitMm;
    }
  }
  return splits;
}

function applySlotTint(material: Material, selected: boolean, paintHovered: boolean): void {
  if (material instanceof MeshStandardMaterial || material instanceof MeshLambertMaterial) {
    if (material.emissiveMap) return;
    if (paintHovered) {
      material.emissive.set(PAINT_HOVER_EMISSIVE);
      material.emissiveIntensity = 0.55;
    } else {
      material.emissive.set(selected ? SELECTED_EMISSIVE : '#000000');
      material.emissiveIntensity = selected ? 0.45 : 0;
    }
  }
}

function hitSlotIndex(event: ThreeEvent<PointerEvent | MouseEvent>, geometry: BufferGeometry): number | undefined {
  if (event.face?.materialIndex !== undefined) return event.face.materialIndex;
  if (event.faceIndex == null) return undefined;
  const triOffset = event.faceIndex * 3;
  const group = geometry.groups.find(g => triOffset >= g.start && triOffset < g.start + g.count);
  return group?.materialIndex;
}

function deckSeams(item: ResolvedLayoutObject, base: Matrix4): StageInstance[] {
  if (item.object.part.id !== STARTER_PART_IDS.deck) return [];
  const width = item.resolved.derived.W;
  const depth = item.resolved.derived.D;
  if (typeof width !== 'number' || typeof depth !== 'number' || width <= 0 || depth <= 0) return [];
  const modules = layoutStageDeckModules(width, depth, 0);
  if (modules.length < 2) return [];
  const top = (item.resolved.derived.E ?? item.resolved.height) + 2;
  return modules.map(module => {
    const local = new Matrix4().compose(
      new Vector3(module.x, top, module.y),
      new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0)),
      new Vector3(Math.max(1, module.width - 30), Math.max(1, module.depth - 30), 1),
    );
    return {
      geometryKey: UNIT_PLANE.key,
      buildGeometry: UNIT_PLANE.build,
      material: seamMaterial,
      matrix: base.clone().multiply(local),
      receiveShadow: true,
    };
  });
}

function PartInstance({ item }: { item: ResolvedLayoutObject }) {
  const { selectedIds, onSelect, workspaceId, assets, materials, paintMode, onPaintFace, onSampleFace } = useContext(StageInteraction);
  const registry = useSurfaceRegistry();
  const display = useStageDisplay();
  const selected = selectedIds.includes(item.object.id);
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);
  useEffect(() => { if (!paintMode) setHoveredSlot(null); }, [paintMode]);
  const finishesKey = useMemo(() => JSON.stringify(item.object.finishes ?? null), [item.object.finishes]);
  const faceSplits = useMemo(() => extractFaceSplits(item.object.finishes), [finishesKey]);
  const meshSolids = useMemo(
    () => item.resolved.solids.filter(solid => !(solid.kind === 'box' && solid.assetId)),
    [item.resolved],
  );
  const partGeometry = useMemo(
    () => buildPartGeometry({
      solids: meshSolids,
      faces: item.resolved.faces,
      placementMesh: item.resolved.placementMesh,
    }, faceSplits ? { faceSplits } : undefined),
    [meshSolids, item.resolved.faces, item.resolved.placementMesh, faceSplits],
  );
  useEffect(() => () => partGeometry.geometry.dispose(), [partGeometry]);

  const colors = useMemo(
    () => new Map(materials.map(material => [material.key, material.color])),
    [materials],
  );
  const catalog = useMemo(
    () => new Map(materials.map(material => [material.key, material])),
    [materials],
  );
  /** Slot groups are per stock material (and face); approximate displayOnly via those keys (e.g. Spanngurt). */
  const displayOnlyMaterials = useMemo(
    () => new Set(meshSolids.filter(solid => solid.displayOnly).map(solid => solid.material)),
    [meshSolids],
  );
  const [surfaces, setSurfaces] = useState<Material[]>([]);
  useLayoutEffect(() => {
    const ownedFactory: Material[] = [];
    const ownedStock: Material[] = [];
    const next: Material[] = partGeometry.slots.map((slot, index) => {
      const finish = resolveSlotFinish(item.object.finishes, slot.face, slot.band)
        ?? slot.finish
        ?? catalog.get(slot.material)?.finish;
      if (finish) {
        const size = partGeometry.slotSizes[index] ?? { widthMm: 1000, heightMm: 1000 };
        const surface = finish.kind === 'registry'
          ? registry.surfaces.find(entry => entry.id === finish.surfaceId)
          : undefined;
        const created = stageMaterials.createSurfaceMaterial(finish, {
          faceWidthMm: size.widthMm,
          faceHeightMm: size.heightMm,
          shading: display.shading,
          textures: display.textures,
          registry: { workspaceId: registry.workspaceId || workspaceId, surface },
        });
        if (created) {
          applySlotTint(created, selected, false);
          ownedFactory.push(created);
          return created;
        }
      }
      const displayOnly = displayOnlyMaterials.has(slot.material);
      const common = {
        color: colors.get(slot.material) ?? FALLBACK_COLOR,
        ...(displayOnly ? { transparent: true, opacity: 0.7, depthWrite: false } : {}),
      };
      const stock = display.shading === 'solid'
        ? new MeshLambertMaterial(common)
        : new MeshStandardMaterial({ ...common, roughness: 0.82, metalness: 0 });
      applySlotTint(stock, selected, false);
      ownedStock.push(stock);
      return stock;
    });
    setSurfaces(next);
    return () => {
      for (const material of ownedFactory) stageMaterials.disposeSurfaceMaterial(material);
      for (const material of ownedStock) material.dispose();
    };
  }, [
    partGeometry, finishesKey, colors, catalog, displayOnlyMaterials,
    display.shading, display.textures, registry.workspaceId, registry.surfaces, workspaceId,
  ]);
  useEffect(() => {
    surfaces.forEach((material, index) => applySlotTint(material, selected, !!paintMode && hoveredSlot === index));
  }, [surfaces, selected, paintMode, hoveredSlot]);

  const matrix = useMemo(() => placementMatrix({
    x: item.object.x,
    y: item.object.y,
    rotation: item.object.rotation,
    elevation: item.elevation,
  }), [item.object.x, item.object.y, item.object.rotation, item.elevation]);

  const seams = useMemo(() => deckSeams(item, matrix), [item, matrix]);
  const pushPullKind = scenePushPullKind(item.definition);
  const owner = useMemo<StageInstanceOwner>(() => ({
    userData: {
      layoutObjectId: item.object.id,
      ...(pushPullKind ? { pushPull: { id: item.object.id, kind: pushPullKind, scope: 'scene' as const } } : {}),
    },
    onClick: (event: ThreeEvent<MouseEvent>) => {
      event.stopPropagation();
      if (paintMode) return;
      onSelect?.(item.object.id, event.shiftKey || event.ctrlKey || event.metaKey);
    },
  }), [item.object.id, onSelect, paintMode, pushPullKind]);
  useStageInstances(seams, owner);

  const handleMeshPointerMove = paintMode
    ? (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation();
      const index = hitSlotIndex(event, partGeometry.geometry);
      const slot = index !== undefined ? partGeometry.slots[index] : undefined;
      setHoveredSlot(slot?.face ? index! : null);
    }
    : undefined;

  const handleMeshPointerOut = paintMode
    ? () => setHoveredSlot(null)
    : undefined;

  const handleMeshClick = paintMode
    ? (event: ThreeEvent<MouseEvent>) => {
      event.stopPropagation();
      const index = hitSlotIndex(event, partGeometry.geometry);
      const slot = index !== undefined ? partGeometry.slots[index] : undefined;
      if (!slot?.face) return;
      if (event.altKey) {
        const sampled = resolveSlotFinish(item.object.finishes, slot.face, slot.band);
        const faceLabel = item.resolved.faces.find(f => f.key === slot.face)?.label ?? slot.face;
        onSampleFace?.(sampled, faceLabel);
      } else {
        onPaintFace?.(item.object.id, slot.face, { allMatchingFaces: event.shiftKey });
      }
    }
    : undefined;

  return <group matrixAutoUpdate={false} matrix={matrix} onClick={owner.onClick} userData={owner.userData}>
    <mesh
      geometry={partGeometry.geometry}
      material={surfaces}
      castShadow
      receiveShadow
      dispose={null}
      onPointerMove={handleMeshPointerMove}
      onPointerOut={handleMeshPointerOut}
      onClick={handleMeshClick}
    />
    {item.resolved.solids.map(solid => solid.kind === 'box' && solid.assetId
      ? <WorkspaceMesh key={solid.id} workspaceId={workspaceId} asset={assets.find(asset => asset.id === solid.assetId)} solid={solid} /> : null)}
  </group>;
}

/** One multi-material mesh per placed catalog part; deck seams stay instanced. */
export function StageParts({ objects }: { objects: readonly ResolvedLayoutObject[] }) {
  return <>{objects.map(item => <PartInstance key={item.object.id} item={item} />)}</>;
}
