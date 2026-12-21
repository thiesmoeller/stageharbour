export type SortDirection = 'asc' | 'desc';

export type SortState<K extends string> = {
  column: K;
  direction: SortDirection;
};

export function toggleSort<K extends string>(current: SortState<K>, column: K): SortState<K> {
  if (current.column === column) {
    return { column, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { column, direction: 'asc' };
}

export function compareSortValues(
  a: string | number | boolean | null | undefined,
  b: string | number | boolean | null | undefined,
  locale: string,
  direction: SortDirection,
): number {
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) return 0;
  // Keep empty / unset values at the bottom regardless of sort direction.
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  let diff: number;
  if (typeof a === 'number' && typeof b === 'number') {
    diff = a - b;
  } else if (typeof a === 'boolean' && typeof b === 'boolean') {
    // True (usable) first in ascending order.
    diff = a === b ? 0 : a ? -1 : 1;
  } else {
    diff = String(a).localeCompare(String(b), locale, { numeric: true, sensitivity: 'base' });
  }
  return direction === 'asc' ? diff : -diff;
}

export function sortByColumn<T, K extends string>(
  rows: readonly T[],
  sort: SortState<K>,
  getValue: (row: T, column: K) => string | number | boolean | null | undefined,
  locale: string,
  tieBreak?: (a: T, b: T) => number,
): T[] {
  return [...rows].sort((a, b) => {
    const primary = compareSortValues(getValue(a, sort.column), getValue(b, sort.column), locale, sort.direction);
    if (primary !== 0) return primary;
    return tieBreak ? tieBreak(a, b) : 0;
  });
}

export function SortableHeader<K extends string>({
  column,
  label,
  sort,
  onSort,
}: {
  column: K;
  label: string;
  sort: SortState<K>;
  onSort: (column: K) => void;
}) {
  const active = sort.column === column;
  const ariaSort = active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none';
  const indicator = active ? (sort.direction === 'asc' ? '▲' : '▼') : '⇅';
  return (
    <th aria-sort={ariaSort}>
      <button
        type="button"
        className={`table-sort-btn${active ? ' is-active' : ''}`}
        onClick={() => onSort(column)}
      >
        <span>{label}</span>
        <span className="table-sort-indicator" aria-hidden="true">{indicator}</span>
      </button>
    </th>
  );
}
