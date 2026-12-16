import { createContext, useContext } from 'react';

type DocumentMemory = Map<symbol, unknown>;
export const DocumentMemoryScope = createContext<DocumentMemory | undefined>(undefined);

export function useDocumentMemory(enabled: boolean) {
  const memory = useContext(DocumentMemoryScope);
  return enabled ? memory : undefined;
}

/** Each owner chooses which values it can restore. Closing a tab drops the entire map. */
export function documentSlot<T>() {
  const key = Symbol();
  return {
    read(memory: DocumentMemory | undefined) {
      return memory?.get(key) as T | undefined;
    },
    write(memory: DocumentMemory | undefined, value: T) {
      memory?.set(key, value);
    },
  };
}

const MAX_RETAINED_DOCUMENTS = 12;

/** Mount only the active editor. Bound the dormant state independently of the visible tab list. */
export function createDocumentMemory() {
  const open = new Map<string, DocumentMemory>();
  return {
    visit(key: string) {
      const memory = open.get(key) ?? new Map();
      open.delete(key);
      open.set(key, memory);
      if (open.size > MAX_RETAINED_DOCUMENTS) {
        const oldest = open.keys().next().value;
        if (oldest !== undefined) open.delete(oldest);
      }
      return memory;
    },
    close(key: string) { open.delete(key); },
  };
}
