import type { VenueGeometry } from '../../shared/layout.js';
import type { LayoutObjectResolution, LayoutObjectResolutionIssue } from '../../shared/layoutObjects.js';
import type { BuildLists } from '../../shared/partLists.js';
import { resolvedKeepClearWarnings } from '../../shared/keepClear.js';
import { resolvedObjectOverlapWarnings } from '../../shared/overlap.js';
import { resolvedOverheadClearance } from '../../shared/overhead.js';

export type SceneIssue = {
  key: string;
  category: 'catalog' | 'resolution' | 'overlap' | 'keep-clear' | 'overhead' | 'stock';
  severity?: 'error' | 'warning';
  message: string;
  english?: string;
  ids: readonly string[];
};

function resolutionKey(issue: LayoutObjectResolutionIssue): string {
  const identity = [issue.objectId, issue.kind];
  if (issue.kind === 'part') {
    const part = issue.issue;
    return JSON.stringify([...identity, part.code, part.path, part.parameter, part.derived, part.variant,
      part.body, part.hole, part.child, part.connector, part.hardware, part.face, part.material, part.field,
      part.formula?.code, part.formula?.position]);
  }
  if ('support' in issue) identity.push(issue.support);
  return JSON.stringify(identity);
}

export function projectSceneIssues(venue: VenueGeometry, resolution: LayoutObjectResolution,
  stock: BuildLists['stock']['warnings'] = [], catalogError?: string, stockCheckFailed = false): SceneIssue[] {
  return [
    ...(catalogError ? [{ key: 'catalog', category: 'catalog' as const, message: catalogError, ids: [] }] : []),
    ...resolution.issues.map(issue => ({
      key: `part-${resolutionKey(issue)}`, category: 'resolution' as const, message: issue.message, ids: [issue.objectId],
      severity: issue.kind === 'part' ? issue.issue.severity : undefined,
    })),
    ...resolvedObjectOverlapWarnings(resolution.objects).map(issue => ({
      key: `overlap-${[issue.aId, issue.bId].sort().join(':')}`, category: 'overlap' as const,
      message: issue.message, english: `Part “${issue.aLabel}” overlaps “${issue.bLabel}”.`, ids: [issue.aId, issue.bId],
    })),
    ...resolvedKeepClearWarnings(venue, resolution.objects).map(issue => ({
      key: `zone-${issue.zoneId}-${issue.objectId}`, category: 'keep-clear' as const, message: issue.message,
      english: `Keep-clear zone “${issue.zoneLabel}” overlaps part “${issue.objectLabel}”.`, ids: [issue.objectId],
    })),
    ...resolvedOverheadClearance(resolution.objects, venue).map(issue => ({
      key: `height-${issue.kind}-${issue.objectId}-${issue.obstructionId}`, category: 'overhead' as const, message: issue.message, ids: [issue.objectId],
    })),
    ...(stockCheckFailed ? [{ key: 'stock-unavailable', category: 'stock' as const,
      message: 'Bestandsprüfung konnte nicht geladen werden.', english: 'Could not load the inventory check.', ids: [] }] : []),
    ...stock.map(issue => ({
      key: `stock-${issue.key}`, category: 'stock' as const, message: issue.message, ids: issue.objectIds,
    })),
  ];
}
