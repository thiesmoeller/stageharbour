import { leaseHolderSchema } from '../../shared/leases.js';
import { isLocalMode } from '../local/mode.js';
import { scopedStorageKey } from '../local/storageScope.js';
import { ApiError, request } from '../api.js';

/** The server lease identifies an account. Reserve its resource in this browser before using it. */
async function reserveResource(resourcePath: string): Promise<() => void> {
  const locks = navigator.locks;
  // Plain HTTP installations lack Web Locks and still use the server lease and revision guard.
  if (!locks) return () => {};
  return new Promise((resolve, reject) => {
    const key = `stageharbour:writer:${resourcePath}`;
    void locks.request(isLocalMode() ? scopedStorageKey(`local:${key}`) : key, { ifAvailable: true }, lock => {
      if (!lock) {
        reject(new ApiError(423, 'Dieser Bereich wird in einem anderen Fenster bearbeitet.'));
        return;
      }
      return new Promise<void>(unlock => resolve(unlock));
    }).catch(reject);
  });
}

export async function acquireResourceWriter(resourcePath: string) {
  const unlock = await reserveResource(resourcePath);
  let acquired = false;
  let releasing: Promise<void> | undefined;
  function release() {
    releasing ??= (acquired ? request(`${resourcePath}/lease/release`, {}).catch(() => {}) : Promise.resolve())
      .then(() => { unlock(); });
    return releasing;
  }
  try {
    const response = await request(`${resourcePath}/lease`, {});
    acquired = true;
    return { holder: leaseHolderSchema.parse(response), release };
  } catch (error) {
    await release();
    throw error;
  }
}

/** Metadata endpoints check the server lease themselves and must not release another session’s lease. */
export async function withResourceReservation<T>(resourcePath: string, operation: () => Promise<T>) {
  const unlock = await reserveResource(resourcePath);
  try { return await operation(); }
  finally { unlock(); }
}
