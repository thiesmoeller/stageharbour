import { useEffect, useId, useRef, useState } from 'react';
import type { LayoutObject } from '../../shared/layout.js';
import type { Group } from '../../shared/groups.js';

export function ObjectList({ objects, groups, selected, batchSelection, onSelect, onClose }: {
  objects: readonly LayoutObject[]; groups: readonly Group[]; selected: ReadonlySet<string>;
  batchSelection?: boolean; onSelect: (ids: string[], keepOpen?: boolean) => void; onClose: () => void;
}) {
  const title = useId();
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [multiple, setMultiple] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { search.current?.focus(); }, []);
  const key = query.trim().toLocaleLowerCase('de');
  const matches = objects.filter(object => object.label.toLocaleLowerCase('de').includes(key));
  const groupedIds = new Set(groups.flatMap(group => group.members.filter(member => member.kind === 'object').map(member => member.id)));
  const byId = new Map(matches.map(object => [object.id, object]));

  function pick(ids: string[]) {
    if (!batchSelection || !multiple) { onSelect(ids); return; }
    const next = new Set(selected);
    if (ids.every(id => next.has(id))) ids.forEach(id => next.delete(id));
    else ids.forEach(id => next.add(id));
    onSelect([...next], true);
  }

  function row(object: LayoutObject) {
    return <li key={object.id}>
      <button type="button" className="quiet" aria-pressed={selected.has(object.id)} onClick={() => pick([object.id])}>{object.label}</button>
    </li>;
  }

  return <section id="workbench-object-list" className="workbench-object-list" aria-labelledby={title}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }}>
    <header><h3 id={title}>Objekte</h3><button type="button" className="quiet" onClick={onClose}>Schließen</button></header>
    <label htmlFor={searchId}>Objekte suchen</label>
    <input ref={search} id={searchId} type="search" value={query} onChange={event => setQuery(event.target.value)} />
    {batchSelection && <label className="object-list-multiple"><input type="checkbox" checked={multiple}
      onChange={event => setMultiple(event.target.checked)} /> Mehrfachauswahl</label>}
    {matches.length ? <ul>
      {groups.map(group => {
        const ids = group.members.map(member => member.id);
        const members = ids.flatMap(id => byId.get(id) ?? []);
        return members.length > 0 && <li key={group.id}>
          <button type="button" className="quiet" aria-pressed={ids.every(id => selected.has(id))}
            onClick={() => pick(ids)}>Gruppe · {members[0]?.label} ({ids.length})</button>
          <ul>{members.map(row)}</ul>
        </li>;
      })}
      {matches.filter(object => !groupedIds.has(object.id)).map(row)}
    </ul> : <p>{objects.length ? 'Keine passenden Objekte.' : 'Das Bühnenbild enthält noch keine Bauteile.'}</p>}
  </section>;
}
