import { SNAP_DISTANCE_MM, type SnapGuide } from '../../shared/snapping.js';
import type { Translate } from '../i18n.js';

export function snapNotice(t: Translate) {
  return t(
    `Snap tolerance ${SNAP_DISTANCE_MM} mm · Front edge at ⅓, ½ and ⅔, short edges at their ends, centreline and 15° angles. Hold Alt to bypass. Overlaps are highlighted.`,
    `Einrasttoleranz ${SNAP_DISTANCE_MM} mm · Vorderseite bei ⅓·½·⅔, Stirnseiten an Enden, Mittellinie und 15°-Winkel. Alt umgeht. Objektüberschneidungen werden angezeigt.`,
  );
}

export function angleText(t: Translate, rotation: number) {
  const degrees = String(Math.round(rotation * 10) / 10);
  return t(degrees, degrees.replace('.', ',')) + '°';
}

export function snapStatusText(t: Translate, input: {
  guides?: SnapGuide[];
  rotation?: number;
  angleSnapped?: boolean;
}) {
  const parts: string[] = [];
  if (input.angleSnapped && input.rotation !== undefined) {
    parts.push(angleText(t, input.rotation));
  }
  const kinds = new Set((input.guides ?? []).map(guide => guide.kind));
  if (kinds.has('wall-edge')) parts.push(t('Wall edge', 'Wandkante'));
  if (kinds.has('wall-anchor')) parts.push(t('Divisions ⅓·½·⅔', 'Teilung ⅓·½·⅔'));
  if (kinds.has('connector')) parts.push(t('Connector', 'Verbinder'));
  if (kinds.has('centreline')) parts.push(t('Centreline', 'Mittellinie'));
  if (!parts.length) return undefined;
  return `${t('Snapped', 'Eingerastet')} · ${parts.join(' · ')}`;
}
