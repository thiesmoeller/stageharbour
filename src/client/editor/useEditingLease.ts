import { useEffect, useRef, useState } from 'react';
import { acquireResourceWriter } from '../workbench/resourceWriter.js';
import { ApiError, request } from '../api.js';
import { LEASE_HEARTBEAT_MS } from '../../shared/leases.js';

type Owner = {
  held: boolean;
  message: string;
  listeners: Set<() => void>;
  timer?: number;
  writer?: Awaited<ReturnType<typeof acquireResourceWriter>>;
  pending: Promise<unknown>;
};

// The panel and object library share ownership and serialize lease requests in this tab.
const owners = new Map<string, Owner>();

function serial<T>(state: Owner, operation: () => Promise<T>): Promise<T> {
  const result = state.pending.then(operation);
  state.pending = result.catch(() => {});
  return result;
}

function notify(state: Owner) {
  state.listeners.forEach(listener => listener());
}

function failed(state: Owner, error: unknown) {
  state.held = false;
  state.message = error instanceof ApiError ? error.message : 'Verbindung unterbrochen. Bearbeitung bitte erneut anfordern.';
  notify(state);
}

export function useEditingLease(base: string, enabled: boolean, heldOnOpen = false) {
  const [, refresh] = useState(0);
  const subscription = useRef<{ base: string; state: Owner }>(undefined);

  useEffect(() => {
    if (!enabled) return;
    const state: Owner = owners.get(base) ?? { held: false, message: '', listeners: new Set(), pending: Promise.resolve() };
    owners.set(base, state);
    subscription.current = { base, state };
    const listener = () => refresh(value => value + 1);
    state.listeners.add(listener);
    if (heldOnOpen) {
      state.held = true;
      state.message = 'Sie bearbeiten diesen Bereich.';
      notify(state);
    } else listener();
    if (!state.timer) state.timer = window.setInterval(() => {
      void serial(state, async () => {
        if (state.held && state.listeners.size) await request(`${base}/lease/heartbeat`, {}).catch(error => failed(state, error));
      });
    }, LEASE_HEARTBEAT_MS);
    return () => {
      subscription.current = undefined;
      state.listeners.delete(listener);
      if (state.listeners.size) return;
      clearInterval(state.timer); state.timer = undefined;
      void serial(state, async () => {
        if (state.listeners.size) return;
        state.held = false; state.message = '';
        await state.writer?.release();
        state.writer = undefined;
        if (!state.listeners.size && owners.get(base) === state) owners.delete(base);
      });
    };
  }, [base, enabled, heldOnOpen]);

  async function acquire() {
    const current = subscription.current;
    if (!enabled || current?.base !== base) return false;
    const { state } = current;
    return serial(state, async () => {
      if (subscription.current !== current) return false;
      try {
        if (heldOnOpen || state.writer) await request(`${base}/lease`, {});
        else state.writer = await acquireResourceWriter(base);
        state.held = true; state.message = 'Sie bearbeiten diesen Bereich.'; notify(state);
        return subscription.current === current;
      } catch (error) { failed(state, error); return false; }
    });
  }

  const state = enabled ? owners.get(base) : undefined;
  return { holding: !!state?.held, message: state?.message ?? '', acquire };
}
