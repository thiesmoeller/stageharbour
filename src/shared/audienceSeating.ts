import {
  EXAMPLE_CHAIR_DEPTH,
  EXAMPLE_CHAIR_WIDTH,
  newPlaceholder,
  type Placeholder,
} from './placeholders.js';
import { snapDrawSegment } from './snapping.js';

/** Individual audience chair footprint (mm), matching EXAMPLE_CHAIR_*. */
export const CHAIR_UNIT_WIDTH_MM = EXAMPLE_CHAIR_WIDTH;
export const CHAIR_UNIT_DEPTH_MM = EXAMPLE_CHAIR_DEPTH;

/** Standard German theatre seating pitch along a row (mm, centre-to-centre). */
export const CHAIR_COL_PITCH_MM = 500;
/** Standard row-to-row pitch including legroom passage (mm, centre-to-centre). */
export const CHAIR_ROW_PITCH_MM = 850;

export function chairWidthForCols(cols: number): number {
  const n = Math.max(1, Math.round(cols));
  return CHAIR_UNIT_WIDTH_MM + (n - 1) * CHAIR_COL_PITCH_MM;
}

export function chairDepthForRows(rows: number): number {
  const n = Math.max(1, Math.round(rows));
  return CHAIR_UNIT_DEPTH_MM + (n - 1) * CHAIR_ROW_PITCH_MM;
}

export function chairColsForWidth(widthMm: number): number {
  if (!Number.isFinite(widthMm) || widthMm <= CHAIR_UNIT_WIDTH_MM) return 1;
  return Math.max(1, Math.round((widthMm - CHAIR_UNIT_WIDTH_MM) / CHAIR_COL_PITCH_MM) + 1);
}

export function chairRowsForDepth(depthMm: number): number {
  if (!Number.isFinite(depthMm) || depthMm <= CHAIR_UNIT_DEPTH_MM) return 1;
  return Math.max(1, Math.round((depthMm - CHAIR_UNIT_DEPTH_MM) / CHAIR_ROW_PITCH_MM) + 1);
}

export type ChairGridLayout = {
  cols: number;
  rows: number;
  count: number;
  chairWidth: number;
  chairDepth: number;
  /** Local chair centres in mm relative to the placeholder centre (x along row, y across rows). */
  chairs: { x: number; y: number }[];
};

/**
 * Tile a chair placeholder's width × depth into discrete audience chairs.
 * A single 450×450 chair resolves to 1×1 at (0, 0) with its exact dimensions.
 */
export function layoutChairGrid(widthMm: number, depthMm: number): ChairGridLayout {
  const cols = chairColsForWidth(widthMm);
  const rows = chairRowsForDepth(depthMm);
  const chairWidth = cols === 1 ? widthMm : CHAIR_UNIT_WIDTH_MM;
  const chairDepth = rows === 1 ? depthMm : CHAIR_UNIT_DEPTH_MM;
  const chairs: { x: number; y: number }[] = [];
  const x0 = -((cols - 1) * CHAIR_COL_PITCH_MM) / 2;
  const y0 = -((rows - 1) * CHAIR_ROW_PITCH_MM) / 2;
  for (let row = 0; row < rows; row++) {
    const y = y0 + row * CHAIR_ROW_PITCH_MM;
    for (let col = 0; col < cols; col++) {
      chairs.push({ x: x0 + col * CHAIR_COL_PITCH_MM, y });
    }
  }
  return { cols, rows, count: cols * rows, chairWidth, chairDepth, chairs };
}

/**
 * Snap a push/pull delta along a chair row/block so pulling adds discrete chairs/rows
 * and pushing removes them down to a minimum of 1, keeping the opposite face fixed.
 */
export function snapChairResizeDelta(
  currentMm: number,
  deltaMm: number,
  axis: 'width' | 'depth',
): number {
  const raw = currentMm + deltaMm;
  const snapped = axis === 'width'
    ? chairWidthForCols(chairColsForWidth(raw))
    : chairDepthForRows(chairRowsForDepth(raw));
  return snapped - currentMm;
}

/**
 * Build a row of audience chairs from two plan points (click start → click end),
 * with 15° angle snap (matching wallFromDrawnSegment).
 */
export function chairRowFromDrawnSegment(
  id: string,
  start: { x: number; y: number },
  end: { x: number; y: number },
  options?: { bypass?: boolean },
): Placeholder | undefined {
  const segment = snapDrawSegment(start, end, { bypass: options?.bypass });
  if (!(segment.length >= 1)) return undefined;
  const cols = Math.max(
    1,
    Math.floor((segment.length + (CHAIR_COL_PITCH_MM - CHAIR_UNIT_WIDTH_MM)) / CHAIR_COL_PITCH_MM),
  );
  const width = chairWidthForCols(cols);
  const rad = segment.rotation * Math.PI / 180;
  const cx = start.x + Math.cos(rad) * width / 2;
  const cy = start.y + Math.sin(rad) * width / 2;
  return {
    ...newPlaceholder('chair', id, Math.round(cx), Math.round(cy)),
    label: cols > 1 ? 'Stuhlreihe' : 'Stuhl',
    width,
    depth: CHAIR_UNIT_DEPTH_MM,
    rotation: segment.rotation,
  };
}
