import { exportListSchema, type ExportRevision } from '../../shared/export.js';
import { sceneSchema, type Scene } from '../../shared/layout.js';
import { buildListsSchema, type BuildLists } from '../../shared/partLists.js';
import { request } from '../api.js';
import { localCapabilities } from '../local/mode.js';

export type ProductionScene = Pick<Scene, 'id' | 'name' | 'productionId' | 'venueId' | 'venueName'>;
export type SceneReviewData = { scene: Scene; lists?: BuildLists; exports?: ExportRevision[] };

export async function loadSceneReview(workspaceId: string, summary: ProductionScene): Promise<SceneReviewData> {
  const base = `/api/workspaces/${workspaceId}/scenes/${summary.id}`;
  const scene = sceneSchema.parse(await request(base));
  if (scene.productionId !== summary.productionId) throw new Error('Das Bühnenbild gehört zu einer anderen Produktion.');
  const [lists, exports] = await Promise.allSettled([
    request(`${base}/stock-demand`).then(value => buildListsSchema.parse(value)),
    localCapabilities.issuedDocuments ? request(`${base}/exports`).then(value => exportListSchema.parse(value)) : Promise.resolve([]),
  ]);
  return { scene, lists: lists.status === 'fulfilled' ? lists.value : undefined,
    exports: exports.status === 'fulfilled' ? exports.value : undefined };
}
