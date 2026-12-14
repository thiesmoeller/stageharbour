import { useState } from 'react';
import { useLocale } from '../i18n.js';
import { workspaceHash } from '../workspaceRoutes.js';
import { PlanEditor } from './PlanEditor.js';
import { PlanOverview } from './PlanOverview.js';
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
    <PlanOverview plan={plan} links={links} venues={venues} />
    <PlanEditor plan={plan} onChange={setPlan} venues={venues} layouts={scenes} />
  </>;
}
