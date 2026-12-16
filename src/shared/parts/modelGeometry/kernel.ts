import type { GeometryDocument } from './document.js';
import type { Vec3 } from '../math.js';

/**
 * Solid-kernel port (ADR 0014). Solidcore is pinned in `crates/solidcore-wasm/` (Rust -> WASM)
 * and consumed via `src/client/kernel/solidcore.ts` / `solidcore.worker.ts`.
 *
 * The saved document stays independent of the kernel's serialized bodies. This interface is the
 * seam; the planar edit engine in `edit.ts` is the fallback/planar implementation while the
 * Solidcore WASM adapter handles exact B-rep extrusions, multi-opening Booleans, curves and
 * tessellation for Bauteil authoring and the Hallenschale.
 */
export type KernelCutKind = 'through' | 'blind' | 'extrude';

export type KernelFaceRef = { bodyId: string; faceId: string };

export type KernelBooleanResult = {
  document: GeometryDocument;
  /** Faces that survived the operation with a stable application id. */
  survived: string[];
  /** Faces split into new ids. */
  split: { from: string; into: string[] }[];
  /** Faces removed by the cut. */
  removed: string[];
};

export type GeometryKernel = {
  readonly name: string;
  extrude(doc: GeometryDocument, faceId: string, depth: number): GeometryDocument | { error: string };
  subtract(
    doc: GeometryDocument,
    target: KernelFaceRef,
    cutterOutline: Vec3[],
    depth: number,
  ): KernelBooleanResult | { error: string };
  /** Enough topology for the Designer to know which finish/connector refs need review. */
  classifyAfterEdit(before: GeometryDocument, after: GeometryDocument): Pick<KernelBooleanResult, 'survived' | 'split' | 'removed'>;
};

/** Sketch plane passed to the B-rep kernel (millimetres, orthonormal x_dir and y_dir). */
export type KernelPlane = {
  origin: [number, number, number];
  x_dir: [number, number, number];
  y_dir: [number, number, number];
};

export type KernelSeg2 =
  | { type: 'line'; a: [number, number]; b: [number, number] }
  | { type: 'arc'; center: [number, number]; radius: number; start: number; sweep: number };

export type KernelLoopInput =
  | { points: [number, number][]; segs?: undefined }
  | { segs: KernelSeg2[]; points?: undefined };

export type KernelRegionInput = KernelLoopInput & {
  holes?: KernelLoopInput[];
};

export type KernelPlanarFaceInput = {
  outer: [number, number, number][];
  holes?: [number, number, number][][];
};

export type KernelPlanarFace = {
  normal: [number, number, number];
  origin: [number, number, number];
  outer: [number, number, number][];
  holes: [number, number, number][][];
};

export type KernelMesh = {
  positions: [number, number, number][];
  normals: [number, number, number][];
  triangles: [number, number, number][];
  tri_face: number[];
  edges: [number, number, number][][];
  seams?: boolean[];
  edge_faces?: number[][];
};

/** Opaque B-rep record returned by Solidcore; kept in session memory, not as the DB source of truth. */
export type KernelBrepRecord = Record<string, unknown>;

export type KernelSolidResponse = {
  ok: boolean;
  error?: string;
  record?: KernelBrepRecord | null;
  volume?: number;
  face_count?: number;
  edge_count?: number;
  mesh?: KernelMesh;
  planar_faces?: KernelPlanarFace[];
};

export type KernelInfo = {
  name: 'solidcore';
  rev: string;
  crate_version: string;
};

export type CurvedWallOpeningSpec = {
  start_deg: number;
  end_deg: number;
  sill?: number;
  head: number;
};

export type AsyncBrepKernel = {
  info(): Promise<KernelInfo>;
  extrudeRegion(req: {
    plane: KernelPlane;
    regions: KernelRegionInput[];
    start: number;
    end: number;
    tessellate?: boolean;
    extract_planar_faces?: boolean;
  }): Promise<KernelSolidResponse>;
  booleanOp(req: {
    op: 'union' | 'subtract' | 'intersect';
    a: KernelBrepRecord;
    b: KernelBrepRecord;
    tessellate?: boolean;
    extract_planar_faces?: boolean;
  }): Promise<KernelSolidResponse>;
  booleanPlanarBody(req: {
    op: 'union' | 'subtract' | 'intersect';
    target_faces: KernelPlanarFaceInput[];
    cutter_plane: KernelPlane;
    cutter_regions: KernelRegionInput[];
    cutter_start: number;
    cutter_end: number;
    tessellate?: boolean;
  }): Promise<KernelSolidResponse>;
  buildCurvedWall(req: {
    center: [number, number];
    radius: number;
    start_deg: number;
    end_deg: number;
    thickness: number;
    height: number;
    elevation?: number;
    openings?: CurvedWallOpeningSpec[];
    tessellate?: boolean;
  }): Promise<KernelSolidResponse>;
  tessellateRecord(req: {
    record: KernelBrepRecord;
    size_hint?: number;
  }): Promise<KernelSolidResponse>;
};

export const planarEditKernelName = 'planar-edit' as const;
export const solidcoreKernelName = 'solidcore' as const;
