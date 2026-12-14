import { useLocale } from '../i18n.js';
import type { PlanDisplayOptions } from '../../shared/planDisplay.js';
import { defaultPlanDisplay } from '../../shared/planDisplay.js';

export function PlanDisplayToggles({ value, onChange, includeUnderlay = false }: {
  value: PlanDisplayOptions;
  onChange: (next: PlanDisplayOptions) => void;
  includeUnderlay?: boolean;
}) {
  const { t } = useLocale();
  function toggle(key: keyof PlanDisplayOptions) {
    onChange({ ...value, [key]: !value[key] });
  }
  return <div className="plan-display-toggles" role="group" aria-label={t("Floor plan display", "Grundriss-Anzeige")}>
    {includeUnderlay && <label className="plan-display-toggle">
      <input type="checkbox" checked={value.showUnderlay} onChange={() => toggle('showUnderlay')} />
      {t("Plan underlay", "Planunterlage")}
    </label>}
    <label className="plan-display-toggle">
      <input type="checkbox" checked={value.showObjectNames} onChange={() => toggle('showObjectNames')} />
      {t("Names", "Namen")}
    </label>
    <label className="plan-display-toggle">
      <input type="checkbox" checked={value.showDimensions} onChange={() => toggle('showDimensions')} />
      {t("Dimensions", "Maße")}
    </label>
    <label className="plan-display-toggle">
      <input type="checkbox" checked={value.showTexts} onChange={() => toggle('showTexts')} />
      {t("Text", "Texte")}
    </label>
    <label className="plan-display-toggle">
      <input type="checkbox" checked={value.showTrusses} onChange={() => toggle('showTrusses')} />
      {t("Trusses", "Traversen")}
    </label>
    <label className="plan-display-toggle">
      <input type="checkbox" checked={value.showLightingFixtures} onChange={() => toggle('showLightingFixtures')} />
      {t("Lighting fixtures", "Scheinwerfer")}
    </label>
    <label className="plan-display-toggle">
      <input type="checkbox" checked={value.showConnections} onChange={() => toggle('showConnections')} />
      {t("Connections", "Verbindungen")}
    </label>
  </div>;
}

export { defaultPlanDisplay };
