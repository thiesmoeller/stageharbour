import { useState } from 'react';
import { useLocale } from '../i18n.js';
import type { SceneIssue } from './sceneIssues.js';

const categories = {
  catalog: ['Catalog', 'Katalog'],
  resolution: ['Parts', 'Bauteile'],
  overlap: ['Overlaps', 'Überschneidungen'],
  'keep-clear': ['Keep-clear zones', 'Freihaltezonen'],
  overhead: ['Overhead clearance', 'Lichte Höhe'],
  stock: ['Inventory', 'Bestand'],
} as const satisfies Record<SceneIssue['category'], readonly [string, string]>;

export function SceneIssueList({ issues, locate, empty }: {
  issues: readonly SceneIssue[];
  locate?: { available: ReadonlySet<string>; run: (ids: string[]) => void };
  empty: string;
}) {
  const { t, language } = useLocale();
  const [category, setCategory] = useState('');
  const visible = category ? issues.filter(issue => issue.category === category) : issues;
  return <>
    {(issues.length > 0 || category) && <label className="workbench-issue-filter">
      {t('Category', 'Kategorie')}
      <select value={category} onChange={event => setCategory(event.target.value)}>
        <option value="">{t('All issues', 'Alle Hinweise')}</option>
        {Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{t(label[0], label[1])}</option>)}
      </select>
    </label>}
    {visible.length > 0 ? <ul className="workbench-issue-list">
      {visible.map(issue => {
        const ids = locate ? issue.ids.filter(id => locate.available.has(id)) : [];
        const severity = issue.severity && (issue.severity === 'error' ? t('Error', 'Fehler') : t('Warning', 'Warnung'));
        const message = language === 'en' ? issue.english ?? issue.message : issue.message;
        const label = <>{severity && `${severity} · `}<span lang={language === 'en' && !issue.english ? 'de' : undefined}>{message}</span></>;
        return <li key={issue.key}>
          {locate && ids.length > 0
            ? <button className="quiet" type="button" onClick={() => locate.run(ids)}>{label}</button>
            : label}
        </li>;
      })}
    </ul> : <p>{category ? t('No issues in this category.', 'Keine Hinweise in dieser Kategorie.') : empty}</p>}
  </>;
}
