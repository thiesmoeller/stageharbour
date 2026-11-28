import { cloneDocument, type GeometryDocument } from './document.js';

/**
 * Editing-session undo stack. One committed gesture is one entry. Escape cancels a preview
 * without pushing. Undo belongs to the session; reopening a revision restores saved geometry only.
 */
export type GeometrySession = {
  current: GeometryDocument;
  past: GeometryDocument[];
  future: GeometryDocument[];
};

export function startSession(document: GeometryDocument): GeometrySession {
  return { current: cloneDocument(document), past: [], future: [] };
}

/** Commit a new document as one undo step (clears redo). */
export function commitGesture(session: GeometrySession, next: GeometryDocument): GeometrySession {
  return {
    current: cloneDocument(next),
    past: [...session.past, cloneDocument(session.current)],
    future: [],
  };
}

/** Replace the preview without recording undo (drag in progress). */
export function previewGesture(session: GeometrySession, next: GeometryDocument): GeometrySession {
  return { ...session, current: cloneDocument(next) };
}

/** Cancel preview and restore the last committed document. */
export function cancelPreview(session: GeometrySession): GeometrySession {
  const last = session.past[session.past.length - 1];
  if (!last) return { ...session, current: cloneDocument(session.current) };
  return { ...session, current: cloneDocument(last) };
}

export function undoGesture(session: GeometrySession): GeometrySession {
  const previous = session.past[session.past.length - 1];
  if (!previous) return session;
  return {
    current: cloneDocument(previous),
    past: session.past.slice(0, -1),
    future: [cloneDocument(session.current), ...session.future],
  };
}

export function redoGesture(session: GeometrySession): GeometrySession {
  const next = session.future[0];
  if (!next) return session;
  return {
    current: cloneDocument(next),
    past: [...session.past, cloneDocument(session.current)],
    future: session.future.slice(1),
  };
}
