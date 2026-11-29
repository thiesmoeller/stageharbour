/**
 * Application-owned editable geometry for Bauteile (ADR 0014).
 * Independent of any solid kernel; the Designer edits this document and the Scene Designer
 * consumes `placementOf` without loading a modelling kernel.
 */
export {
  GEOMETRY_DOCUMENT_VERSION,
  allocId,
  bodyEdges,
  bodyFaces,
  cloneDocument,
  emptyGeometryDocument,
  geometryDocumentSchema,
  parseGeometryDocument,
  type FaceLoop,
  type GeometryBody,
  type GeometryDocument,
  type GeometryEdge,
  type GeometryFace,
  type GeometryGroup,
  type GeometryId,
  type GeometryVertex,
  type OpenContour,
  type WorkPlane,
} from './document.js';
export { bakeResolvedSolidsToGeometry } from './bake.js';
export {
  drawClosedOutline,
  drawOnFace,
  extrudeFace,
  extrudeNewBodyFromFace,
  moveEdge,
  moveVertex,
  bodyBounds,
  moveGeometryBodies,
  pushPullBodyFace,
  pushPullRegion,
  rotateEdge,
  rotateGeometryBodies,
  splitFaceByPolyline,
  splitGeometryBody,
  type DrawResult,
  type EditFailure,
  type ExtrudeResult,
  type ImprintResult,
  type MoveResult,
  type PushPullResult,
  type SplitBodyGeomResult,
  type SplitFaceResult,
} from './edit.js';
export {
  placementOf,
  type GeometryPlacement,
  type PlacementMesh,
} from './placement.js';
export { documentValid, loopPositions, polygonNormal } from './validate.js';
export { repairSelfIntersectingPolygon3, repairSelfIntersectingRing } from './polygonRepair.js';
export {
  cancelPreview,
  commitGesture,
  previewGesture,
  redoGesture,
  startSession,
  undoGesture,
  type GeometrySession,
} from './session.js';
export {
  planarEditKernelName,
  type GeometryKernel,
  type KernelBooleanResult,
  type KernelCutKind,
  type KernelFaceRef,
} from './kernel.js';
export {
  addGeometryOutline,
  addGeometryRect,
  geometryDrawableCount,
  geometryExtrudePreview,
  geometryFaceLoop,
  geometryHandles,
  geometryOf,
  GEOMETRY_MATERIAL_KINDS,
  geometryPickSolids,
  geometryBodyBounds,
  geometryFaceBoundaryCandidates,
  geometryInferenceCandidates,
  imprintGeometryOutline,
  moveGeometrySelection,
  pushPullGeometryFace,
  rotateGeometrySelection,
  setGeometryBodyMaterial,
  splitGeometryBodyAt,
  splitGeometryFaceByPolyline,
  usesEditableGeometry,
  withGeometry,
  type GeometryDrawResult,
  type GeometryPushPullResult,
  type GeometrySplitBodyResult,
} from './designerBridge.js';
