import { useState } from 'react';
import { useLocale } from '../i18n.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { PlanningWorkspace } from './PlanningWorkspace.js';
import { demoProductionPlan, updateDemoPlan } from './sample.js';

export function ProductionDemo({ name, productionId, scenes, venues }: {
  name: string; productionId: string;
  scenes: { id: string; name: string; venueName: string }[];
  venues: { id: string; name: string }[];
}) {
  const { t } = useLocale();
  const [plan, setPlan] = useState(() => demoProductionPlan(productionId, name));
  const links = scenes.map(scene => ({
    id: scene.id, href: workspaceHash({ section: 'plans', workbench: true, productionId, sceneId: scene.id }),
    label: `${scene.venueName} · ${scene.name}`,
  }));
  return <>
    <p>{t('Fictional example. Planning changes last until you reload or close this tab and are excluded from workspace files.',
      'Fiktives Beispiel. Die Planung bleibt bis zum Neuladen oder Schließen des Tabs erhalten. Die Arbeitsbereichsdatei enthält sie nicht.')}</p>
    <PlanningWorkspace plan={plan} onChange={next => {
      updateDemoPlan(productionId, next);
      setPlan(next);
    }} productionId={productionId} links={links} venues={venues} layouts={scenes} />
  </>;
}
