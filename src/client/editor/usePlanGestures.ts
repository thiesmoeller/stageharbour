import { useRef, type PointerEvent } from 'react';

type Point = { x: number; y: number };
export type PlanView = { zoom: number; pan: Point };
type PlanPointer = PointerEvent<SVGSVGElement>;

function measure(points: Map<number, Point>) {
  const iterator = points.values();
  const a = iterator.next().value!;
  const b = iterator.next().value ?? a;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
}

// Single touches belong to the current tool. A second touch takes over the
// gesture until both fingers lift, so the final release cannot commit a drag.
export function usePlanGestures(view: PlanView, update: (next: PlanView) => void, options: {
  disabled?: boolean; cancelEdit?: () => void; review?: boolean;
} = {}) {
  const points = useRef(new Map<number, Point>()).current;
  const start = useRef<{
    view: PlanView; centre: Point; fingers: ReturnType<typeof measure>; scale: number;
  } | null>(null);

  function down(event: PlanPointer) {
    const middleDrag = options.review && event.button === 1 && view.zoom > 1;
    if ((event.pointerType !== 'touch' && !middleDrag) || options.disabled) return;
    if (middleDrag) event.preventDefault();
    points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (points.size === 1 && !(options.review && view.zoom > 1)) return;
    if (points.size > 1 || middleDrag) {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (points.size > 2) return;
    options.cancelEdit?.();
    const rect = event.currentTarget.getBoundingClientRect();
    start.current = {
      view, centre: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      fingers: measure(points), scale: event.currentTarget.getScreenCTM()?.a || 1,
    };
  }

  function move(event: PlanPointer) {
    if (!points.has(event.pointerId)) return;
    points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!start.current) return;
    event.stopPropagation();
    const { view: initial, fingers, centre, scale } = start.current;
    if (points.size !== (fingers.distance ? 2 : 1)) return;
    const now = measure(points);
    const ratio = fingers.distance ? now.distance / fingers.distance : 1;
    const zoom = Math.max(options.review ? 1 : .4, Math.min(options.review ? 4 : 8, initial.zoom * ratio));
    const nextScale = scale * zoom / initial.zoom;
    // Keep the drawing point under the midpoint. Plan Y increases upwards.
    update({ zoom, pan: {
      x: initial.pan.x + (fingers.x - centre.x) / scale - (now.x - centre.x) / nextScale,
      y: initial.pan.y - (fingers.y - centre.y) / scale + (now.y - centre.y) / nextScale,
    } });
  }

  function end(event: PlanPointer) {
    if (!points.delete(event.pointerId)) return;
    if (start.current) event.stopPropagation();
    if (!points.size) start.current = null;
  }

  return { onPointerDownCapture: down, onPointerMoveCapture: move, onPointerUpCapture: end, onPointerCancelCapture: end };
}
