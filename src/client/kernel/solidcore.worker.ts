import { createSolidcoreKernel } from './solidcore.js';

type Kernel = ReturnType<typeof createSolidcoreKernel>;

type WorkerRequest =
  | { id: number; method: 'info' }
  | { id: number; method: 'extrudeRegion'; params: Parameters<Kernel['extrudeRegion']>[0] }
  | { id: number; method: 'booleanOp'; params: Parameters<Kernel['booleanOp']>[0] }
  | { id: number; method: 'booleanPlanarBody'; params: Parameters<Kernel['booleanPlanarBody']>[0] }
  | { id: number; method: 'buildCurvedWall'; params: Parameters<Kernel['buildCurvedWall']>[0] }
  | { id: number; method: 'tessellateRecord'; params: Parameters<Kernel['tessellateRecord']>[0] };

type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

const kernel = createSolidcoreKernel();

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    let result: unknown;
    switch (req.method) {
      case 'info':
        result = await kernel.info();
        break;
      case 'extrudeRegion':
        result = await kernel.extrudeRegion(req.params);
        break;
      case 'booleanOp':
        result = await kernel.booleanOp(req.params);
        break;
      case 'booleanPlanarBody':
        result = await kernel.booleanPlanarBody(req.params);
        break;
      case 'buildCurvedWall':
        result = await kernel.buildCurvedWall(req.params);
        break;
      case 'tessellateRecord':
        result = await kernel.tessellateRecord(req.params);
        break;
    }
    const reply: WorkerResponse = { id: req.id, ok: true, result };
    self.postMessage(reply);
  } catch (err) {
    const reply: WorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(reply);
  }
};
