import type { GeometryDocument } from './document.js';
import type { Vec3 } from '../math.js';

/**
 * Provisional solid-kernel port (ADR 0014). Solidcore is the first candidate: Rust → WASM in a
 * worker, with a JS adapter that round-trips the application geometry document. Adoption stays
 * provisional until the ADR acceptance check passes on representative parts in the browser.
 *
 * The saved document stays independent of the kernel’s serialized bodies. This interface is the
 * seam; the planar edit engine in `edit.ts` is the current implementation.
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

/** Placeholder until a Solidcore WASM adapter is evaluated against the acceptance check. */
export const planarEditKernelName = 'planar-edit' as const;
