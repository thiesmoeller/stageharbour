import { z } from 'zod';
import { surfaceFinishSchema, type SurfaceFinish } from '../../surfaces.js';
import type { Vec3 } from '../math.js';

export type { Vec3 };

export const GEOMETRY_DOCUMENT_VERSION = 1 as const;
/** Same envelope as parametric parts; kept local to avoid an import cycle with definition.ts. */
const MAX_COORD_MM = 100_000;

export type GeometryId = string;

export type WorkPlane = {
  origin: Vec3;
  /** Unit normal. */
  normal: Vec3;
  /** Unit in-plane axis (u). */
  u: Vec3;
};

export type GeometryVertex = { id: GeometryId; position: Vec3 };

export type GeometryEdge = {
  id: GeometryId;
  /** Endpoints, order is the edge direction. */
  vertexIds: [GeometryId, GeometryId];
  curve: 'line';
};

export type FaceLoop = {
  /** Oriented edge cycle; `reversed[i]` means walk the edge against its stored direction. */
  edgeIds: GeometryId[];
  reversed: boolean[];
};

export type GeometryFace = {
  id: GeometryId;
  outer: FaceLoop;
  holes: FaceLoop[];
  normal: Vec3;
  /** A point on the supporting plane. */
  origin: Vec3;
  /** Loose face not yet in a body, or a selectable region on a face awaiting push/pull. */
  role: 'face' | 'region';
  /** Owning face when `role` is `region`. */
  parentFaceId?: GeometryId;
  /** Optional per-face surface finish override (PBR library, RAL paint, or custom workspace surface). */
  finish?: SurfaceFinish;
};

export type GeometryBody = {
  id: GeometryId;
  faceIds: GeometryId[];
  edgeIds: GeometryId[];
  vertexIds: GeometryId[];
  solid: boolean;
  /** Stock material key from the library; unset until the author assigns one. */
  material?: string;
  /** Optional body-level surface finish (overrides stock material finish unless a face overrides it). */
  finish?: SurfaceFinish;
};

export type OpenContour = {
  id: GeometryId;
  edgeIds: GeometryId[];
  vertexIds: GeometryId[];
};

export type GeometryGroup = {
  id: GeometryId;
  label?: string;
  bodyIds: GeometryId[];
  groupIds: GeometryId[];
};

export type GeometryDocument = {
  schemaVersion: typeof GEOMETRY_DOCUMENT_VERSION;
  nextId: number;
  vertices: GeometryVertex[];
  edges: GeometryEdge[];
  faces: GeometryFace[];
  bodies: GeometryBody[];
  groups: GeometryGroup[];
  openContours: OpenContour[];
};

const vec3Schema = z.strictObject({
  x: z.number().min(-MAX_COORD_MM).max(MAX_COORD_MM),
  y: z.number().min(-MAX_COORD_MM).max(MAX_COORD_MM),
  z: z.number().min(-MAX_COORD_MM).max(MAX_COORD_MM),
});

const idSchema = z.string().regex(/^g[0-9]+$/);

const loopSchema = z.strictObject({
  edgeIds: z.array(idSchema).min(3).max(256),
  reversed: z.array(z.boolean()).min(3).max(256),
});

export const geometryDocumentSchema = z.strictObject({
  schemaVersion: z.literal(GEOMETRY_DOCUMENT_VERSION),
  nextId: z.int().positive().max(1_000_000),
  vertices: z.array(z.strictObject({ id: idSchema, position: vec3Schema })).max(20_000),
  edges: z.array(z.strictObject({
    id: idSchema,
    vertexIds: z.tuple([idSchema, idSchema]),
    curve: z.literal('line'),
  })).max(40_000),
  faces: z.array(z.strictObject({
    id: idSchema,
    outer: loopSchema,
    holes: z.array(loopSchema).max(64),
    normal: vec3Schema,
    origin: vec3Schema,
    role: z.enum(['face', 'region']),
    parentFaceId: idSchema.optional(),
    finish: surfaceFinishSchema.optional(),
  })).max(10_000),
  bodies: z.array(z.strictObject({
    id: idSchema,
    faceIds: z.array(idSchema).max(10_000),
    edgeIds: z.array(idSchema).max(40_000),
    vertexIds: z.array(idSchema).max(20_000),
    solid: z.boolean(),
    material: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/).optional(),
    finish: surfaceFinishSchema.optional(),
  })).max(500),
  groups: z.array(z.strictObject({
    id: idSchema,
    label: z.string().trim().min(1).max(80).optional(),
    bodyIds: z.array(idSchema).max(500),
    groupIds: z.array(idSchema).max(500),
  })).max(500),
  openContours: z.array(z.strictObject({
    id: idSchema,
    edgeIds: z.array(idSchema).max(256),
    vertexIds: z.array(idSchema).max(256),
  })).max(500),
});

export function emptyGeometryDocument(): GeometryDocument {
  return {
    schemaVersion: GEOMETRY_DOCUMENT_VERSION,
    nextId: 1,
    vertices: [],
    edges: [],
    faces: [],
    bodies: [],
    groups: [],
    openContours: [],
  };
}

export function parseGeometryDocument(value: unknown):
  | { ok: true; document: GeometryDocument }
  | { ok: false; message: string } {
  const parsed = geometryDocumentSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? 'Ungültiges Geometrie-Dokument' };
  }
  return { ok: true, document: parsed.data };
}

export function allocId(doc: GeometryDocument): GeometryId {
  const id = `g${doc.nextId}`;
  doc.nextId += 1;
  return id;
}

export function bodyFaces(doc: GeometryDocument, body: GeometryBody): GeometryFace[] {
  return body.faceIds
    .map(id => doc.faces.find(face => face.id === id))
    .filter((face): face is GeometryFace => face !== undefined && face.role === 'face');
}

export function bodyEdges(doc: GeometryDocument, body: GeometryBody): GeometryEdge[] {
  return body.edgeIds
    .map(id => doc.edges.find(edge => edge.id === id))
    .filter((edge): edge is GeometryEdge => edge !== undefined);
}

export function cloneDocument(doc: GeometryDocument): GeometryDocument {
  return structuredClone(doc);
}
