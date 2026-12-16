import { createSeedSnapshot } from './seed.js';
import { parseSnapshot, serializeSnapshot, type LocalSnapshot } from './snapshot.js';
import { localDatabaseName } from './storageScope.js';

/** Unscoped name from before / and /preview/ were isolated — read once to migrate. */
const LEGACY_DB_NAME = 'stageharbour-local';
const STORE_NAME = 'snapshot';
const SNAPSHOT_KEY = 'current';
const DB_VERSION = 1;

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB-Anfrage fehlgeschlagen.'));
  });
}

function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB konnte nicht geöffnet werden.'));
  });
}

/** Copy the old shared database when this deployment's scoped one is still empty. */
async function readLegacySnapshot(): Promise<LocalSnapshot | undefined> {
  if (localDatabaseName() === LEGACY_DB_NAME) return undefined;
  try {
    const db = await openDb(LEGACY_DB_NAME);
    try { return await readPersisted(db); }
    finally { db.close(); }
  } catch {
    // A newer /preview/ snapshot or a missing legacy DB must not block this site.
    return undefined;
  }
}

async function readPersisted(db: IDBDatabase): Promise<LocalSnapshot | undefined> {
  const tx = db.transaction(STORE_NAME, 'readonly');
  const raw = await idbRequest(tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY));
  if (raw === undefined) return undefined;
  return parseSnapshot(raw);
}

const GENERATION_KEY = 'generation';

function commitSnapshot(db: IDBDatabase, update: (current: unknown) => LocalSnapshot) {
  return new Promise<{ snapshot: LocalSnapshot; generation: string }>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const read = store.get(SNAPSHOT_KEY);
    const generation = crypto.randomUUID();
    let snapshot: LocalSnapshot;
    read.onsuccess = () => {
      try {
        snapshot = update(read.result);
        store.put(snapshot, SNAPSHOT_KEY);
        store.put(generation, GENERATION_KEY);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
    tx.oncomplete = () => resolve({ snapshot, generation });
    tx.onabort = () => reject(tx.error ?? new Error('Lokale Änderung konnte nicht gespeichert werden.'));
  });
}

export type LocalStore = {
  getSnapshot(): LocalSnapshot;
  refresh?(): Promise<void>;
  replaceSnapshot(snapshot: LocalSnapshot): Promise<void>;
  resetToSeed(): Promise<LocalSnapshot>;
  mutate(update: (draft: LocalSnapshot) => void): Promise<LocalSnapshot>;
};

export async function openLocalStore(): Promise<LocalStore> {
  const db = await openDb(localDatabaseName());
  let cache = await readPersisted(db);
  let generation: string | undefined;
  if (!cache) {
    const seed = await readLegacySnapshot() ?? createSeedSnapshot();
    // Another window may have initialized this deployment while reading the legacy DB.
    const committed = await commitSnapshot(db, current => current === undefined ? serializeSnapshot(seed) : parseSnapshot(current));
    cache = committed.snapshot;
    generation = committed.generation;
  }

  async function commit(update: (current: unknown) => LocalSnapshot) {
    const committed = await commitSnapshot(db, update);
    cache = committed.snapshot;
    generation = committed.generation;
    return structuredClone(cache);
  }

  return {
    getSnapshot() { return structuredClone(cache!); },
    async refresh() {
      const store = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME);
      const latest: unknown = await idbRequest(store.get(GENERATION_KEY));
      if (typeof latest === 'string' && latest !== generation) {
        cache = parseSnapshot(await idbRequest(store.get(SNAPSHOT_KEY)));
        generation = latest;
      }
    },
    async replaceSnapshot(snapshot) {
      await commit(() => serializeSnapshot(snapshot));
    },
    resetToSeed() {
      return commit(() => serializeSnapshot(createSeedSnapshot()));
    },
    mutate(update) {
      return commit(current => {
        const draft = parseSnapshot(current);
        update(draft);
        return serializeSnapshot(draft);
      });
    },
  };
}
