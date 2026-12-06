import { Color } from 'three';
import type { LayoutPartIndex } from '../../shared/layoutObjects.js';
import { buildPartGeometry } from '../../shared/parts/geometry.js';
import type { ResolvedPart } from '../../shared/parts/resolve.js';

type ScreenVertex = { x: number; y: number; depth: number };
type Triangle = { a: ScreenVertex; b: ScreenVertex; c: ScreenVertex; depth: number; color: string };

/** A static view of the same mesh the scene uses, projected from above the audience. */
export function drawCatalogueThumbnail(canvas: HTMLCanvasElement, part: ResolvedPart, context: LayoutPartIndex['context']) {
  const drawing = canvas.getContext('2d');
  if (!drawing) return false;
  drawing.clearRect(0, 0, canvas.width, canvas.height);
  const { geometry, slots } = buildPartGeometry(part);
  try {
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const indices = geometry.getIndex();
    if (!positions.count || !indices?.count) return false;

    const vertices: ScreenVertex[] = [];
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
      const screenX = .94 * x + .342 * z;
      const screenY = .171 * x - .866 * y - .47 * z;
      vertices.push({ x: screenX, y: screenY, depth: .296 * x + .5 * y - .814 * z });
      left = Math.min(left, screenX); right = Math.max(right, screenX);
      top = Math.min(top, screenY); bottom = Math.max(bottom, screenY);
    }
    const scale = Math.min((canvas.width - 18) / (right - left), (canvas.height - 18) / (bottom - top));
    if (!Number.isFinite(scale) || scale <= 0) return false;
    for (const point of vertices) {
      point.x = (point.x - (right + left) / 2) * scale + canvas.width / 2;
      point.y = (point.y - (top + bottom) / 2) * scale + canvas.height / 2;
    }

    const triangles: Triangle[] = [];
    for (const group of geometry.groups) {
      const material = slots[group.materialIndex ?? 0]?.material;
      const base = new Color((material ? context.material(material)?.color : undefined) ?? '#889da6');
      const shades = [.55, .7, .85, 1, 1.15].map(light => base.clone().multiplyScalar(light).getStyle());
      for (let i = group.start; i < group.start + group.count; i += 3) {
        const first = indices.getX(i);
        const a = vertices[first]!, b = vertices[indices.getX(i + 1)]!, c = vertices[indices.getX(i + 2)]!;
        const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (area <= 0.02) continue;
        const light = -.35 * normals.getX(first) + .75 * normals.getY(first) - .55 * normals.getZ(first);
        const shade = Math.min(4, Math.max(0, Math.round((light + .45) * 2.8)));
        triangles.push({ a, b, c, depth: (a.depth + b.depth + c.depth) / 3, color: shades[shade]! });
      }
    }
    triangles.sort((a, b) => a.depth - b.depth);
    drawing.lineWidth = .4;
    for (const triangle of triangles) {
      drawing.fillStyle = drawing.strokeStyle = triangle.color;
      drawing.beginPath();
      drawing.moveTo(triangle.a.x, triangle.a.y);
      drawing.lineTo(triangle.b.x, triangle.b.y);
      drawing.lineTo(triangle.c.x, triangle.c.y);
      drawing.closePath();
      drawing.fill();
      drawing.stroke();
    }
    return triangles.length > 0;
  } finally { geometry.dispose(); }
}
