import { useMemo } from 'react';
import type { StageCameraMemory, StageCameraPose } from '../stage/StageCanvas.js';
import { documentSlot, useDocumentMemory } from './documentMemory.js';

const cameras = documentSlot<Map<string, StageCameraPose>>();

export function useStageCameraMemory(scope: string | undefined, view: string): StageCameraMemory | undefined {
  const memory = useDocumentMemory(!!scope);
  return useMemo(() => {
    if (!memory || !scope) return;
    const key = JSON.stringify([scope, view]);
    return {
      read: () => cameras.read(memory)?.get(key),
      write: pose => {
        let saved = cameras.read(memory);
        if (!saved) cameras.write(memory, saved = new Map());
        saved.set(key, pose);
        if (saved.size > 12) {
          const oldest = saved.keys().next().value;
          if (oldest !== undefined) saved.delete(oldest);
        }
      },
    };
  }, [memory, scope, view]);
}
