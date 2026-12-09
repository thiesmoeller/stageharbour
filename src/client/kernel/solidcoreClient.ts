import type {
  AsyncBrepKernel,
  KernelInfo,
  KernelSolidResponse,
} from '../../shared/parts/modelGeometry/kernel.js';

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
};

let singleton: AsyncBrepKernel | undefined;

/**
 * Lazy Web Worker client for Solidcore WASM in the browser.
 * Only spawned when the Bauteil-Designer or Hallenschale editor invokes a B-rep operation.
 */
export function getSolidcoreWorkerKernel(): AsyncBrepKernel {
  if (singleton) return singleton;

  let worker: Worker | undefined;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  function ensureWorker(): Worker {
    if (!worker) {
      worker = new Worker(new URL('./solidcore.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
        const msg = event.data;
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        if (msg.ok) entry.resolve(msg.result);
        else entry.reject(new Error(msg.error ?? 'Solidcore worker error'));
      };
      worker.onerror = (event) => {
        const err = new Error(event.message || 'Solidcore worker crashed');
        for (const entry of pending.values()) entry.reject(err);
        pending.clear();
        worker = undefined;
      };
    }
    return worker;
  }

  function call<T>(method: string, params?: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      ensureWorker().postMessage(params === undefined ? { id, method } : { id, method, params });
    });
  }

  singleton = {
    info: () => call<KernelInfo>('info'),
    extrudeRegion: params => call<KernelSolidResponse>('extrudeRegion', params),
    booleanOp: params => call<KernelSolidResponse>('booleanOp', params),
    booleanPlanarBody: params => call<KernelSolidResponse>('booleanPlanarBody', params),
    buildCurvedWall: params => call<KernelSolidResponse>('buildCurvedWall', params),
    tessellateRecord: params => call<KernelSolidResponse>('tessellateRecord', params),
  };
  return singleton;
}
