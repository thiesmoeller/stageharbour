import { useContext, useMemo } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { BoxGeometry, CylinderGeometry, MeshStandardMaterial, TorusGeometry } from 'three';
import type { PlacedHinge, ResolvedJointPlacement } from '../../shared/jointPlacement.js';
import { StageInteraction } from './StageElements.js';

const UNIT_BOX = new BoxGeometry(1, 1, 1);
const UNIT_CYLINDER = new CylinderGeometry(0.5, 0.5, 1, 12);
const PIN_RING = new TorusGeometry(10, 2.8, 10, 18);

const STEEL_MATERIAL = new MeshStandardMaterial({
  color: '#4a5562',
  roughness: 0.28,
  metalness: 0.82,
});

const STEEL_SELECTED_MATERIAL = new MeshStandardMaterial({
  color: '#6b7c8f',
  roughness: 0.24,
  metalness: 0.85,
  emissive: '#3b4a59',
  emissiveIntensity: 0.4,
});

const RING_MATERIAL = new MeshStandardMaterial({
  color: '#f59e0b',
  roughness: 0.26,
  metalness: 0.55,
  emissive: '#92400e',
  emissiveIntensity: 0.35,
});

const RING_SELECTED_MATERIAL = new MeshStandardMaterial({
  color: '#fbbf24',
  roughness: 0.22,
  metalness: 0.55,
  emissive: '#f59e0b',
  emissiveIntensity: 0.75,
});

function HingeMesh({ hinge, selected }: { hinge: PlacedHinge; selected: boolean }) {
  const { position, leafADir, leafBDir, dimensions } = hinge;
  const { length, leafWidth, leafThickness, knuckleDiameter, pinDiameter } = dimensions;
  const knuckleR = knuckleDiameter / 2;
  const leafOffset = knuckleR + leafWidth / 2;
  const visibleLeafThickness = Math.max(leafThickness, 4);

  const angleA = Math.atan2(-leafADir.y, leafADir.x);
  const angleB = Math.atan2(-leafBDir.y, leafBDir.x);
  const steelMat = selected ? STEEL_SELECTED_MATERIAL : STEEL_MATERIAL;
  const ringMat = selected ? RING_SELECTED_MATERIAL : RING_MATERIAL;

  return <group position={[position.x, position.y, position.z]}>
    {/* Leaf A */}
    <mesh
      geometry={UNIT_BOX}
      material={steelMat}
      position={[leafADir.x * leafOffset, 0, leafADir.y * leafOffset]}
      rotation={[0, angleA, 0]}
      scale={[leafWidth, length, visibleLeafThickness]}
      castShadow
      receiveShadow
      dispose={null}
    />
    {/* Leaf B */}
    <mesh
      geometry={UNIT_BOX}
      material={steelMat}
      position={[leafBDir.x * leafOffset, 0, leafBDir.y * leafOffset]}
      rotation={[0, angleB, 0]}
      scale={[leafWidth, length, visibleLeafThickness]}
      castShadow
      receiveShadow
      dispose={null}
    />
    {/* Rolled knuckle (Ø 9 mm) */}
    <mesh
      geometry={UNIT_CYLINDER}
      material={steelMat}
      scale={[knuckleDiameter, length, knuckleDiameter]}
      castShadow
      receiveShadow
      dispose={null}
    />
    {/* Loose ring pin (Ø 6 mm, protruding at top) */}
    <mesh
      geometry={UNIT_CYLINDER}
      material={ringMat}
      position={[0, 7, 0]}
      scale={[pinDiameter, length + 18, pinDiameter]}
      castShadow
      dispose={null}
    />
    {/* Aushebering (ring grip on top of loose pin — unmistakable DIN 56923 silhouette) */}
    <mesh
      geometry={PIN_RING}
      material={ringMat}
      position={[0, length / 2 + 18, 0]}
      rotation={[0, angleA, 0]}
      castShadow
      dispose={null}
    />
  </group>;
}

/**
 * 3D DIN 56923 loose-pin scenery hinges for all active layout joints (wall↔wall and wall↔Stützdreieck).
 * Lives inside RaumsichtCanvas's millimetre world-space group (`<group scale={0.001}>`).
 */
export function StageJoints({ joints }: { joints: readonly ResolvedJointPlacement[] }) {
  const { selectedIds, onSelect, planDisplay } = useContext(StageInteraction);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  if (!planDisplay.showConnections || joints.length === 0) return null;

  return <group name="stage-joints">
    {joints.map(placement => {
      const selected = selectedSet.has(placement.joint.a.object) || selectedSet.has(placement.joint.b.object);
      const handleClick = (event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation();
        onSelect?.(placement.joint.a.object, event.shiftKey || event.ctrlKey || event.metaKey);
      };
      return <group key={placement.key} onClick={handleClick} userData={{ jointId: placement.joint.id ?? placement.key }}>
        {placement.hinges.map((hinge, index) => (
          <HingeMesh key={index} hinge={hinge} selected={selected} />
        ))}
      </group>;
    })}
  </group>;
}
