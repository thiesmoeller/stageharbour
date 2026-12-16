import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { ApiError, request } from '../api.js';
import { Autosave, SaveConflict } from '../editor/autosave.js';
import { execute, history, type History } from '../../shared/history.js';
import type { Layout, Scene } from '../../shared/layout.js';
import { canonicalJson } from '../../shared/parts/catalogPlans.js';
import { documentSlot, useDocumentMemory } from './documentMemory.js';

const savedHistory = documentSlot<{ revision: number; venueVersionId: string; history: History }>();
const sceneSelection = documentSlot<string[]>();

export function useStageDocument(workspaceId: string, initial: Scene, workbench: boolean) {
  const memory = useDocumentMemory(workbench);
  const [state, setState] = useState(() => {
    const saved = savedHistory.read(memory);
    return saved?.revision === initial.revision && saved.venueVersionId === initial.venueVersionId && canonicalJson(saved.history.present) === canonicalJson(initial.layout)
      ? { ...saved.history, present: structuredClone(initial.layout) } : history(initial.layout);
  });
  const [selectedIds, setSelectedIds] = useState(() => {
    const ids = sceneSelection.read(memory) ?? [];
    const available = new Set(initial.layout.objects.map(object => object.id));
    return ids.filter(id => available.has(id));
  });
  const [saver] = useState(() => new Autosave(initial.layout, initial.revision, async (layout, revision) => {
    try {
      const result = await request(`/api/workspaces/${workspaceId}/scenes/${initial.id}/layout`, { revision, layout }, 'PUT');
      return z.object({ revision: z.number().int() }).parse(result).revision;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 409 || error.status === 423)) {
        throw new SaveConflict(error.status === 423 ? 'lease' : 'revision');
      }
      throw error;
    }
  }));
  const saveState = useSyncExternalStore(saver.subscribe, saver.getSnapshot);
  useLayoutEffect(() => {
    if (saveState.status === 'saved' && !saveState.dirty) savedHistory.write(memory, { revision: saveState.revision, venueVersionId: initial.venueVersionId, history: state });
  }, [memory, saveState, state, initial.venueVersionId]);
  useLayoutEffect(() => { sceneSelection.write(memory, selectedIds); }, [memory, selectedIds]);

  function transact(layout: Layout) {
    if (layout === state.present) return;
    setState(current => execute(current, layout));
    saver.queue(layout);
  }

  return { state, setState, selectedIds, setSelectedIds, saver, saveState, transact };
}
