import type { PartMaterial } from '../../shared/parts/definition.js';
import { useLocale } from '../i18n.js';
import type { PartIssue } from '../../shared/parts/issues.js';
import type { ResolvedPart } from '../../shared/parts/resolve.js';

/** Zuschnittliste, Zubehör, Unterbauteile and Gewicht of the current resolve. */
export function CutListPanel({ resolved, materials }: { resolved: ResolvedPart | undefined; materials: readonly PartMaterial[] }) {
  const { locale, t } = useLocale();
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false });
  const kg = (value: number) => `${number.format(value)} kg`;
  const m = (millimetres: number) => `${number.format(millimetres / 1000)} m`;
  const m2 = (squareMillimetres: number) => `${number.format(squareMillimetres / 1_000_000)} m²`;
  const shapeLabels = { round: t('Round bar', 'Rundstab'), tube: t('Tube', 'Rohr') };
  if (!resolved) return <p className="muted">{t("No preview available.", "Keine Vorschau verfügbar.")}</p>;
  const name = (key: string) => materials.find(material => material.key === key)?.name ?? key;
  const { beams, sheets } = resolved.cutList;
  return <div className="designer-cutlist" data-testid="designer-cutlist">
    <p className="designer-weight"><span>{t("Weight", "Gewicht")}</span> <strong data-testid="designer-weight">{kg(resolved.weightKg)}</strong></p>
    {beams.length > 0 && <table className="designer-table compact">
      <caption>{t("Profiles", "Profile")}</caption>
      <thead><tr><th scope="col">Material</th><th scope="col">{t("Length", "Länge")}</th><th scope="col">{t("Quantity", "Stück")}</th><th scope="col">{t("Total", "Gesamt")}</th><th scope="col">{t("Weight", "Gewicht")}</th></tr></thead>
      <tbody>{beams.map((row, index) => <tr key={index}>
        <td>{name(row.material)}{row.shape && <span className="muted-inline"> · {shapeLabels[row.shape]}</span>}</td>
        <td>{row.lengthMm} mm</td><td>{row.count}</td><td>{m(row.totalLengthMm)}</td><td>{kg(row.weightKg)}</td>
      </tr>)}</tbody>
    </table>}
    {sheets.length > 0 && <table className="designer-table compact">
      <caption>{t("Sheets", "Platten")}</caption>
      <thead><tr><th scope="col">Material</th><th scope="col">{t("Cut size", "Zuschnitt")}</th><th scope="col">{t("Quantity", "Stück")}</th><th scope="col">{t("Net area", "Netto")}</th><th scope="col">{t("Weight", "Gewicht")}</th></tr></thead>
      <tbody>{sheets.map((row, index) => <tr key={index}>
        <td>{name(row.material)}</td>
        <td>{row.widthMm} × {row.heightMm} × {number.format(row.thicknessMm)} mm
          {row.hemMm !== undefined && <span className="muted-inline" data-testid="designer-cut-hem">{t(` · Cut to ${row.cutWidthMm} × ${row.cutHeightMm} mm with a ${row.hemMm} mm hem`, ` · Zuschnitt ${row.cutWidthMm} × ${row.cutHeightMm} mm mit ${row.hemMm} mm Saum`)}</span>}</td>
        <td>{row.count}</td>
        <td>{m2(row.areaMm2)}</td><td>{kg(row.weightKg)}</td>
      </tr>)}</tbody>
    </table>}
    {resolved.hardware.length > 0 && <table className="designer-table compact">
      <caption>{t("Hardware", "Zubehör")}</caption>
      <thead><tr><th scope="col">Material</th><th scope="col">{t("Quantity", "Stück")}</th><th scope="col">{t("Weight", "Gewicht")}</th></tr></thead>
      <tbody>{resolved.hardware.map(row => <tr key={row.material}>
        <td>{name(row.material)}</td><td>{row.quantity}</td><td>{kg(row.weightKg)}</td>
      </tr>)}</tbody>
    </table>}
    {resolved.partCounts.length > 0 && <table className="designer-table compact">
      <caption>{t("Sub-parts", "Unterbauteile")}</caption>
      <thead><tr><th scope="col">{t("Part", "Bauteil")}</th><th scope="col">{t("Variant", "Variante")}</th><th scope="col">{t("Quantity", "Stück")}</th></tr></thead>
      <tbody>{resolved.partCounts.map((row, index) => <tr key={index}>
        <td>{row.name}</td><td>{row.variant ?? '–'}</td><td>{row.count}</td>
      </tr>)}</tbody>
    </table>}
    {!beams.length && !sheets.length && !resolved.hardware.length && <p className="muted">{t("This configuration has no cut list.", "In dieser Einstellung entsteht kein Zuschnitt.")}</p>}
  </div>;
}

/** Findings of the current check; errors block saving. Clicking one selects what it is about. */
export function IssueList({ issues, onSelect }: {
  issues: readonly Pick<PartIssue, 'severity' | 'message'>[];
  onSelect?: (index: number) => void;
}) {
  const { t } = useLocale();
  const errors = issues.filter(item => item.severity === 'error').length;
  return <div className="designer-issues" data-testid="designer-issues">
    <p className={errors ? 'designer-issue-summary error-text' : 'designer-issue-summary'}>
      {errors ? t(errors === 1 ? '1 error prevents saving.' : `${errors} errors prevent saving.`, `${errors} ${errors === 1 ? 'Fehler verhindert' : 'Fehler verhindern'} das Speichern.`)
        : issues.length ? t("Review the warnings before saving.", "Keine Fehler; Hinweise beachten.") : t("No errors found.", "Keine Fehler gefunden.")}
    </p>
    {issues.length > 0 && <ul>
      {issues.map((item, index) => <li key={index} className={item.severity}>
        {onSelect ? <button type="button" className="link-button" onClick={() => onSelect(index)}>{item.message}</button> : item.message}
      </li>)}
    </ul>}
  </div>;
}
