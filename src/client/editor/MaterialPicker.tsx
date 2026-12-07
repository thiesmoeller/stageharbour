import { useLocale } from '../i18n.js';
import { MIXED_PROPERTY } from '../../shared/editing.js';
import { MATERIAL_LIBRARY, toLibraryRef } from '../stage/materialLibrary.js';

/** CAD multi-edit picker: shared value, empty, or “—” when selection disagrees (Figma/Blender). */
export default function MaterialPicker({ value, id = 'surface-finish', onChange, mixed = false }: {
  value?: string; id?: string; onChange?: (value: string) => void; mixed?: boolean;
}) {
  const { t } = useLocale();
  const selectValue = mixed ? MIXED_PROPERTY : (value ?? '');
  return <>
    <label htmlFor={id}>{t("Finish · Material library", "Oberfläche · Materialbibliothek")}</label>
    <select
      id={id}
      name="finish"
      aria-label={mixed ? t("Finish (mixed)", "Oberfläche (gemischt)") : t("Finish", "Oberfläche")}
      {...(onChange
        ? {
          value: selectValue,
          onChange: event => {
            const next = event.target.value;
            if (next === MIXED_PROPERTY) return;
            onChange(next);
          },
        }
        : { defaultValue: value ?? '' })}
    >
      {mixed && <option value={MIXED_PROPERTY}>{t("— mixed —", "— gemischt —")}</option>}
      <option value="">{t("Plywood (default)", "Sperrholz (Standard)")}</option>
      {MATERIAL_LIBRARY.map(item =>
        <option key={item.id} value={toLibraryRef(item.id)}>{item.label} · {item.category}</option>)}
    </select>
  </>;
}
