import type { ComponentProps } from 'react';
import type { ToolIcon } from '../../editor/ToolIcon.js';

/** Modelling tools of the Designer's tool rail, with single-key shortcuts where the tool has one. */
export const MODEL_TOOLS = [
  { id: 'select', label: ["Select", "Auswählen"], key: " ", keyLabel: ["Space", "Leertaste"], hint: ["Click to select. Shift adds and Ctrl toggles. Ctrl+A selects all. Delete or Backspace removes the selection. Drag left to right to select enclosed objects, or right to left to also select intersecting objects. Double-click to open a group. Ctrl+right-click opens the radial tool menu.", "Anklicken wählt. Umschalt fügt hinzu, Strg schaltet um. Strg+A wählt alles. Entf oder Rücktaste löscht die Auswahl. Ziehen von links wählt innen, von rechts schneidet. Doppelklick öffnet eine Gruppe. Strg+Rechtsklick öffnet das Werkzeug-Kreismenü."] },
  { id: 'move', label: ["Move", "Verschieben"], key: "m", keyLabel: ["M", "M"], hint: ["Click an inference point such as a corner or midpoint, then click the destination. Use the arrow keys or Shift to lock an axis. Hold Ctrl at the destination to copy.", "Bezugspunkt aus der Inferenz (Ecke, Mitte, …) klicken, dann Zielpunkt. Pfeiltasten oder Umschalt sperren eine Achse. Strg beim Ziel kopiert."] },
  { id: 'rotate', label: ["Rotate", "Drehen"], key: "q", keyLabel: ["Q", "Q"], hint: ["Select a body. Choose an inference point such as a midpoint or corner for the pivot. Then click a start and end point. Use the arrow keys to select the red X, green Y, or blue Z axis, or type the angle. Hold Ctrl to copy.", "Körper wählen. Drehpunkt aus der Inferenz (Mittelpunkt/Ecke — Label erscheint). Dann Hebel: Start- und Endpunkt. Pfeiltasten = Achse (rot X, grün Y, blau Z). Winkel eintippen geht auch. Strg kopiert."] },
  { id: 'pushpull', label: ["Push/Pull", "Drücken/Ziehen"], key: "p", keyLabel: ["P", "P"], hint: ["Click a face or a drawn region, then click the new position. On a region, a positive distance pulls out and a negative distance pushes in. Double-click to repeat the last distance. Hold Ctrl to create a new body from the face.", "Fläche oder gezeichneten Bereich anklicken, dann die neue Lage. Auf einem Bereich: positives Maß zieht heraus, negatives Maß drückt hinein. Doppelklick wiederholt den letzten Abstand. Strg erzeugt einen neuen Körper von der Fläche."] },
  { id: 'split', label: ["Split", "Teilen"], key: "k", keyLabel: ["K", "K"], hint: ["Click a body. Use the arrow keys to cycle through cut directions. Click the cut position or type a distance. To split a face instead of a body, draw a line from edge to edge.", "Körper anklicken. Pfeiltasten blättern durch die Schnittrichtungen. Lage klicken oder Abstand eintippen. Zum Teilen einer Fläche statt des Körpers: Linie von Kante zu Kante."] },
  { id: 'paint', label: ["Paint", "Anstreichen"], key: "b", keyLabel: ["B", "B"], hint: ["Click any face to paint it with the active material. Hold Shift to paint the whole body. Choose Erase in the palette to clear a face finish.", "Beliebige Fläche anklicken, um sie mit dem aktiven Material anzustreichen. Umschalt streicht den ganzen Körper. „Entfernen“ in der Palette setzt die Fläche zurück."] },
  { id: 'rect', label: ["Rectangle", "Rechteck"], key: "r", keyLabel: ["R", "R"], hint: ["Click two corners. Lock the plane with an arrow key, even before the first click: Right for red X, Left for blue Z, Up for green Y. This keeps the drawing on that plane. Draw a profile on a panel, then push it inward to cut a hole. Enter dimensions such as 1200;600. Hold Shift for a square.", "Zwei Ecken. Pfeiltasten sperren die Ebene (auch vor dem ersten Klick): Rechts = rot/X, Links = blau/Z, Hoch = grün/Y — so bleibt die Zeichnung in der Luft statt am Boden. Auf einer Platte bleibt es ein Umriss, bis Drücken/Ziehen nach hinten das Loch schneidet. „1200;600“ und Enter. Umschalt = Quadrat."] },
  { id: 'line', label: ["Line", "Linie"], key: "l", keyLabel: ["L", "L"], hint: ["Click points in sequence. Press B to switch between straight lines and arcs. Starting on a face keeps the drawing in its plane. Use the arrow keys to lock the plane and Shift to lock an axis. Earlier vertices provide endpoint and height hints. Click the starting point to close the profile. Push a closed profile inward to cut a hole. Backspace removes the last segment.", "Punkte nacheinander (B schaltet zwischen Gerade und Bogen). Erster Klick auf eine Fläche hält die Zeichnung in deren Ebene. Pfeiltasten sperren die Ebene (auch vor dem ersten Klick). Umschalt sperrt die Achsen-Inferenz (rot/grün/blau). Frühere Eckpunkte der Linie liefern Endpunkt- und Höhen-Hinweise. Zum Startpunkt (Schließen-Markierung) schließt. Auf einer Platte: schließen ergibt einen Umriss, Drücken/Ziehen nach hinten schneidet das Loch. Rücktaste nimmt den letzten Abschnitt zurück."] },
  { id: 'circle', label: ["Circle", "Kreis"], key: "c", keyLabel: ["C", "C"], hint: ["Click the centre, then the radius. Use the arrow keys to lock the plane. On a panel, push the profile inward to cut a hole. You can enter a radius and segment count separated by a semicolon.", "Mittelpunkt, dann Radius. Pfeiltasten sperren die Ebene. Auf einer Platte bleibt er ein Umriss, bis Drücken/Ziehen nach hinten das Loch schneidet. Optional „Radius;Segmente“."] },
  { id: 'polygon', label: ["Polygon", "Vieleck"], key: "v", keyLabel: ["V", "V"], hint: ["Click the centre, then the radius. Use the arrow keys to lock the plane. On a panel, push the profile inward to cut a hole. To enter a radius and side count, type values such as 500;8.", "Mittelpunkt, dann Radius. Pfeiltasten sperren die Ebene. Auf einer Platte bleibt es ein Umriss, bis Drücken/Ziehen nach hinten das Loch schneidet. Seiten in Maße, z. B. „500;8“."] },
  { id: 'tape', label: ["Tape measure", "Maßband"], key: "t", keyLabel: ["T", "T"], hint: ["Click two points to measure the distance.", "Zwei Punkte klicken, um den Abstand zu messen."] },
  { id: 'interact', label: ["Try out", "Ausprobieren"], key: "i", keyLabel: ["I", "I"], hint: ["Click a part to cycle through its states, such as a door opening and closing. Changes are for preview.", "Bauteil anklicken schaltet seine Zustände (Tür auf/zu) – ohne zu speichern."] },
] as const;

export type ModelMessage = string | readonly [english: string, german: string];

export type ModelToolId = (typeof MODEL_TOOLS)[number]['id'];
export const TOUCH_TOOL_HINTS: Record<ModelToolId, readonly [string, string]> = {
  select: ['Tap to select.', 'Zum Auswählen antippen.'],
  move: ['Tap a reference point, then the destination.', 'Bezugspunkt und Ziel antippen.'],
  rotate: ['Tap the pivot, then the start and end.', 'Drehpunkt, Start und Ende antippen.'],
  pushpull: ['Tap a face, then the new position.', 'Fläche und neue Lage antippen.'],
  split: ['Tap a body, then the cut position.', 'Körper und Schnittposition antippen.'],
  paint: ['Tap any face to paint it.', 'Beliebige Fläche zum Anstreichen antippen.'],
  rect: ['Tap two opposite corners.', 'Zwei Gegenecken antippen.'],
  line: ['Tap points in sequence.', 'Punkte nacheinander antippen.'],
  circle: ['Tap the centre, then the radius.', 'Mittelpunkt und Radius antippen.'],
  polygon: ['Tap the centre, then the radius.', 'Mittelpunkt und Radius antippen.'],
  tape: ['Tap two points to measure.', 'Zum Messen zwei Punkte antippen.'],
  interact: ['Tap a part to try it out.', 'Zum Ausprobieren Bauteil antippen.'],
};

export const DRAWING_TOOLS: readonly ModelToolId[] = ['move', 'rotate', 'pushpull', 'split', 'paint', 'rect', 'line', 'circle', 'polygon'];

/** Icons shared by the tool rail and the Ctrl+RMB pie menu. */
export const MODEL_TOOL_ICONS: Record<ModelToolId, ComponentProps<typeof ToolIcon>['name']> = {
  select: 'select', move: 'move', rotate: 'rotate', pushpull: 'pushPull', split: 'split', paint: 'paint',
  rect: 'rectangle', line: 'line', circle: 'circle', polygon: 'polygon', tape: 'measure', interact: 'audience',
};

/**
 * Pie order (12 o’clock, clockwise): edit tools first, then draw — so Drehen and
 * Drücken/Ziehen sit next to each other for fast Ctrl+RMB flicks.
 */
export const PIE_TOOLS: readonly ModelToolId[] = [
  'select', 'move', 'rotate', 'pushpull', 'split', 'paint', 'rect', 'line', 'circle', 'polygon', 'tape', 'interact',
];

/** Short labels on the pie where the full tool name would wrap into neighbours. */
export const PIE_TOOL_LABELS: Partial<Record<ModelToolId, readonly [string, string]>> = {
  pushpull: ['Push/Pull', 'Drücken'],
  interact: ['Try', 'Probe'],
};

/** Tools that stay available in read-only mode (also on the pie). */
export const VIEW_TOOLS: readonly ModelToolId[] = ['select', 'tape', 'interact'];

export function toolForKey(key: string): ModelToolId | undefined {
  const lower = key.toLowerCase();
  return MODEL_TOOLS.find(tool => tool.key === lower)?.id;
}

/**
 * Numbers typed into the value box: `750`, `1200;600`, `-25`, with a decimal comma or point.
 * A semicolon separates values (German locale convention for paired Maße).
 */
export function parseValueBox(text: string): number[] | undefined {
  const parts = text.trim().split(/\s*;\s*/);
  if (!parts.length || parts.some(part => !part)) return undefined;
  const values = parts.map(part => Number(part.replace(',', '.').replace(/\s*mm$/i, '').replace(/\s*°$/, '')));
  return values.every(Number.isFinite) ? values : undefined;
}

export { isTypingTarget } from '../../keyboard.js';
