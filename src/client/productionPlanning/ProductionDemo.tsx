import { useState } from 'react';
import { useLocale } from '../i18n.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { PlanningWorkspace } from './PlanningWorkspace.js';
import { samplePlan } from './sample.js';

export function ProductionDemo({ name, productionId, scenes, venues }: {
  name: string; productionId: string;
  scenes: { id: string; name: string; venueName: string }[];
  venues: { id: string; name: string }[];
}) {
  const { t } = useLocale();
  const [plan, setPlan] = useState(() => samplePlan(name));
  const links = scenes.map(scene => ({
    id: scene.id, href: workspaceHash({ section: 'plans', workbench: true, productionId, sceneId: scene.id }),
    label: `${scene.venueName} · ${scene.name}`,
  }));
  return <>
    <p>{t('Fictional example. Changes are discarded when you leave this view.',
      'Fiktives Beispiel. Änderungen werden beim Verlassen dieser Ansicht verworfen.')}</p>
    <PlanningWorkspace plan={plan} onChange={setPlan} productionId={productionId} links={links} venues={venues} layouts={scenes} />
  </>;
}
