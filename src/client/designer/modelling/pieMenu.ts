/** Geometry for the modelling Ctrl+RMB pie / marking menu. */

/** Inner hub: release here cancels without changing the tool (px). */
export const PIE_INNER_RADIUS = 48;
/** Ring radius where wedge buttons sit (px). Sized so 11 chips (~72px) clear each other. */
export const PIE_RING_RADIUS = 158;
/** Half-size of a wedge chip; outer pie diameter uses ring + this. */
export const PIE_ITEM_EXTENT = 52;

/**
 * Sector under the pointer relative to the pie centre.
 * Angle 0 is 12 o’clock, increasing clockwise — matches the visual layout.
 */
export function pieSectorAt(
  dx: number,
  dy: number,
  count: number,
  innerRadius = PIE_INNER_RADIUS,
): number | 'dead' {
  if (count <= 0) return 'dead';
  const dist = Math.hypot(dx, dy);
  if (dist < innerRadius) return 'dead';
  // atan2(x, -y): top → 0, right → π/2, bottom → π, left → 3π/2
  let angle = Math.atan2(dx, -dy);
  if (angle < 0) angle += Math.PI * 2;
  return Math.min(count - 1, Math.floor((angle / (Math.PI * 2)) * count));
}

/** Centre of wedge `index` on a ring of `radius` (SVG/CSS y-down coords). */
export function pieWedgeCenter(index: number, count: number, radius: number): { x: number; y: number } {
  const mid = ((index + 0.5) / count) * Math.PI * 2;
  return { x: Math.sin(mid) * radius, y: -Math.cos(mid) * radius };
}
