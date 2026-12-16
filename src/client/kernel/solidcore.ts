import type {
  AsyncBrepKernel,
  CurvedWallOpeningSpec,
  KernelBrepRecord,
  KernelInfo,
  KernelPlanarFaceInput,
  KernelPlane,
  KernelRegionInput,
  KernelSolidResponse,
} from '../../shared/parts/modelGeometry/kernel.js';
import initWasm, {
  boolean_op,
  boolean_planar_body,
  build_curved_wall,
  extrude_region,
  initSync,
  kernel_info,
  tessellate_record,
} from './solidcore-pkg/stageharbour_solidcore_wasm.js';

let initPromise: Promise<void> | undefined;

async function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      if (typeof window === 'undefined' && typeof self === 'undefined') {
        const [{ readFile }, { fileURLToPath }] = await Promise.all([
          import('node:fs/promises'),
          import('node:url'),
        ]);
        const wasmUrl = new URL('./solidcore-pkg/stageharbour_solidcore_wasm_bg.wasm', import.meta.url);
        const bytes = await readFile(fileURLToPath(wasmUrl));
        initSync({ module: bytes });
      } else {
        await initWasm();
      }
    })();
  }
  await initPromise;
}

/**
 * Direct async wrapper over the pinned Solidcore WASM module.
 * Use in Web Workers (`solidcore.worker.ts`) in the browser, or directly in Node tests.
 */
export function createSolidcoreKernel(): AsyncBrepKernel {
  return {
    async info(): Promise<KernelInfo> {
      await ensureInitialized();
      return JSON.parse(kernel_info()) as KernelInfo;
    },

    async extrudeRegion(req: {
      plane: KernelPlane;
      regions: KernelRegionInput[];
      start: number;
      end: number;
      tessellate?: boolean;
      extract_planar_faces?: boolean;
    }): Promise<KernelSolidResponse> {
      await ensureInitialized();
      return JSON.parse(extrude_region(JSON.stringify(req))) as KernelSolidResponse;
    },

    async booleanOp(req: {
      op: 'union' | 'subtract' | 'intersect';
      a: KernelBrepRecord;
      b: KernelBrepRecord;
      tessellate?: boolean;
      extract_planar_faces?: boolean;
    }): Promise<KernelSolidResponse> {
      await ensureInitialized();
      return JSON.parse(boolean_op(JSON.stringify(req))) as KernelSolidResponse;
    },

    async booleanPlanarBody(req: {
      op: 'union' | 'subtract' | 'intersect';
      target_faces: KernelPlanarFaceInput[];
      cutter_plane: KernelPlane;
      cutter_regions: KernelRegionInput[];
      cutter_start: number;
      cutter_end: number;
      tessellate?: boolean;
    }): Promise<KernelSolidResponse> {
      await ensureInitialized();
      return JSON.parse(boolean_planar_body(JSON.stringify(req))) as KernelSolidResponse;
    },

    async buildCurvedWall(req: {
      center: [number, number];
      radius: number;
      start_deg: number;
      end_deg: number;
      thickness: number;
      height: number;
      elevation?: number;
      openings?: CurvedWallOpeningSpec[];
      tessellate?: boolean;
    }): Promise<KernelSolidResponse> {
      await ensureInitialized();
      return JSON.parse(build_curved_wall(JSON.stringify(req))) as KernelSolidResponse;
    },

    async tessellateRecord(req: {
      record: KernelBrepRecord;
      size_hint?: number;
    }): Promise<KernelSolidResponse> {
      await ensureInitialized();
      return JSON.parse(tessellate_record(JSON.stringify(req))) as KernelSolidResponse;
    },
  };
}
