/** Modelling tools of the Designer's tool rail, with single-key shortcuts where the tool has one. */
export const MODEL_TOOLS = [
  { id: 'select', label: 'Auswählen', key: ' ', keyLabel: 'Leertaste', hint: 'Anklicken wählt. Umschalt fügt hinzu, Strg schaltet um. Strg+A wählt alles. Entf oder Rücktaste löscht die Auswahl. Ziehen von links wählt innen, von rechts schneidet. Doppelklick öffnet eine Gruppe. Strg+Rechtsklick öffnet das Werkzeug-Kreismenü.' },
  { id: 'move', label: 'Verschieben', key: 'm', keyLabel: 'M', hint: 'Bezugspunkt aus der Inferenz (Ecke, Mitte, …) klicken, dann Zielpunkt. Pfeiltasten oder Umschalt sperren eine Achse. Strg beim Ziel kopiert.' },
  { id: 'rotate', label: 'Drehen', key: 'q', keyLabel: 'Q', hint: 'Körper wählen. Drehpunkt aus der Inferenz (Mittelpunkt/Ecke — Label erscheint). Dann Hebel: Start- und Endpunkt. Pfeiltasten = Achse (rot X, grün Y, blau Z). Winkel eintippen geht auch. Strg kopiert.' },
  { id: 'pushpull', label: 'Drücken/Ziehen', key: 'p', keyLabel: 'P', hint: 'Fläche oder Öffnungsbereich anklicken, dann die neue Lage. Auf einer Öffnung: in den Körper drücken (Maß = Tiefe, Materialstärke = durch). Doppelklick wiederholt den letzten Abstand. Strg erzeugt einen neuen Körper von der Fläche.' },
  { id: 'split', label: 'Teilen', key: 'k', keyLabel: 'K', hint: 'Körper anklicken. Pfeiltasten blättern durch die Schnittrichtungen. Lage klicken oder Abstand eintippen. Zum Teilen einer Fläche statt des Körpers: Linie von Kante zu Kante.' },
  { id: 'rect', label: 'Rechteck', key: 'r', keyLabel: 'R', hint: 'Zwei Ecken. Pfeiltasten sperren die Ebene (auch vor dem ersten Klick): Rechts = rot/X, Links = blau/Z, Hoch = grün/Y — so bleibt die Zeichnung in der Luft statt am Boden. Auf einer Platte bleibt es ein Umriss, bis Drücken/Ziehen nach hinten das Loch schneidet. „1200;600“ und Enter. Umschalt = Quadrat.' },
  { id: 'line', label: 'Linie', key: 'l', keyLabel: 'L', hint: 'Punkte nacheinander (B schaltet zwischen Gerade und Bogen). Erster Klick auf eine Fläche hält die Zeichnung in deren Ebene. Pfeiltasten sperren die Ebene (auch vor dem ersten Klick). Umschalt sperrt die Achsen-Inferenz (rot/grün/blau). Frühere Eckpunkte der Linie liefern Endpunkt- und Höhen-Hinweise. Zum Startpunkt (Schließen-Markierung) schließt. Auf einer Platte: schließen ergibt einen Umriss, Drücken/Ziehen nach hinten schneidet das Loch. Rücktaste nimmt den letzten Abschnitt zurück.' },
  { id: 'circle', label: 'Kreis', key: 'c', keyLabel: 'C', hint: 'Mittelpunkt, dann Radius. Pfeiltasten sperren die Ebene. Auf einer Platte bleibt er ein Umriss, bis Drücken/Ziehen nach hinten das Loch schneidet. Optional „Radius;Segmente“.' },
  { id: 'polygon', label: 'Vieleck', key: 'v', keyLabel: 'V', hint: 'Mittelpunkt, dann Radius. Pfeiltasten sperren die Ebene. Auf einer Platte bleibt es ein Umriss, bis Drücken/Ziehen nach hinten das Loch schneidet. Seiten in Maße, z. B. „500;8“.' },
  { id: 'tape', label: 'Maßband', key: 't', keyLabel: 'T', hint: 'Zwei Punkte klicken, um den Abstand zu messen.' },
  { id: 'interact', label: 'Ausprobieren', key: 'i', keyLabel: 'I', hint: 'Bauteil anklicken schaltet seine Zustände (Tür auf/zu) – ohne zu speichern.' },
] as const;

export type ModelToolId = (typeof MODEL_TOOLS)[number]['id'];
export const DRAWING_TOOLS: readonly ModelToolId[] = ['move', 'rotate', 'pushpull', 'split', 'rect', 'line', 'circle', 'polygon'];

/** Icons shared by the tool rail and the Ctrl+RMB pie menu. */
export const MODEL_TOOL_ICONS: Record<ModelToolId, string> = {
  select: '↖', move: '✥', rotate: '⟳', pushpull: '⇳', split: '✂', rect: '▭', line: '╱', circle: '○', polygon: '⬠', tape: '⟷', interact: '☝',
};

/**
 * Pie order (12 o’clock, clockwise): edit tools first, then draw — so Drehen and
 * Drücken/Ziehen sit next to each other for fast Ctrl+RMB flicks.
 */
export const PIE_TOOLS: readonly ModelToolId[] = [
  'select', 'move', 'rotate', 'pushpull', 'split', 'rect', 'line', 'circle', 'polygon', 'tape', 'interact',
];

/** Short labels on the pie where the full tool name would wrap into neighbours. */
export const PIE_TOOL_LABELS: Partial<Record<ModelToolId, string>> = {
  pushpull: 'Drücken',
  interact: 'Probe',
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

/** Whether a key press belongs to an editable control and must not reach the canvas shortcuts. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = (target as HTMLInputElement).type;
  return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(type);
}
