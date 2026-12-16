import type { LayoutObject } from '../../shared/layout.js';

export type AdaptationMatch = { source?: LayoutObject; target?: LayoutObject; kind: 'identity' | 'inferred' | 'unmatched' };

function fingerprint(object: LayoutObject) {
  return JSON.stringify([object.label, object.part.id, object.variant ?? null]);
}

function uniqueCopies(objects: readonly LayoutObject[]) {
  const unique = new Map<string, LayoutObject | null>();
  for (const object of objects) {
    const key = fingerprint(object);
    unique.set(key, unique.has(key) ? null : object);
  }
  return unique;
}

/** A copied adaptation has new IDs. Infer a match only when a label/part/variant is unique on both sides. */
export function matchAdaptationObjects(source: readonly LayoutObject[], target: readonly LayoutObject[]): AdaptationMatch[] {
  const targetById = new Map(target.map(object => [object.id, object]));
  const sourceIds = new Set(source.map(object => object.id));
  const remainingSource = source.filter(object => !targetById.has(object.id));
  const remainingTarget = target.filter(object => !sourceIds.has(object.id));
  const uniqueSource = uniqueCopies(remainingSource);
  const uniqueTarget = uniqueCopies(remainingTarget);
  const claims = new Set<string>();
  const matches = source.map((object): AdaptationMatch => {
    const identical = targetById.get(object.id);
    if (identical) return { source: object, target: identical, kind: 'identity' };
    const signature = fingerprint(object);
    const candidate = uniqueTarget.get(signature);
    if (candidate && uniqueSource.get(signature)) {
      claims.add(candidate.id);
      return { source: object, target: candidate, kind: 'inferred' };
    }
    return { source: object, kind: 'unmatched' };
  });
  return [...matches, ...remainingTarget.filter(object => !claims.has(object.id)).map((object): AdaptationMatch => ({
    target: object, kind: 'unmatched',
  }))];
}
