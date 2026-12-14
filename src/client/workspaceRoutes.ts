/** Hash paths for workspace destinations (U02 / U07). Account entry routes stay in main.tsx. */

export type WorkspaceLocation =
  | { section: 'plans' }
  | WorkbenchLocation
  | { section: 'plans'; sceneId: string }
  | { section: 'venues'; venueId?: string; workbench?: true }
  | { section: 'bestand'; tab?: 'parts'; workbench?: true }
  | { section: 'designer'; partId?: string; fromStock?: true; workbench?: true }
  | { section: 'treasuryDemo' }
  | { section: 'account' }
  | { section: 'admin' }
  | { section: 'help' }
  | { section: 'help'; topic: string };

const productionPages = { adaptations: 'adaptations', review: 'review', documents: 'documents', planning: 'planning' } as const;
const legacyProductionPages = { anpassungen: 'adaptations', pruefung: 'review', dokumente: 'documents', planung: 'planning' } as const;
export type ProductionPage = typeof productionPages[keyof typeof productionPages];

export type WorkbenchLocation = { section: 'plans'; workbench: true } & (
  | { productionId?: never; sceneId?: never; page?: never }
  | { productionId?: never; sceneId: string; page?: never }
  | { productionId: string; sceneId?: string; page?: never }
  | { productionId: string; sceneId?: never; page: ProductionPage }
  | { productionId: string; sceneId?: never; page: 'crew'; crewSceneId?: string }
);

export function workspaceHome(): WorkbenchLocation {
  return { section: 'plans', workbench: true };
}

export function parseWorkspaceLocation(raw: string): WorkspaceLocation | undefined {
  const path = raw.replace(/^#/, '');
  if (!path || path === '/' || path === '/productions' || path === '/produktionen') return workspaceHome();
  const nextRoot = /^\/(?:next\/)?(?:productions|produktionen)$/;
  if (nextRoot.test(path)) return { section: 'plans', workbench: true };
  const productionRoot = /^\/(?:next\/)?(?:productions|produktionen)\/([^/]+)/;
  const crew = /^\/(?:next\/)?(?:productions|produktionen)\/([^/]+)\/crew(?:\/([^/]+))?$/.exec(path);
  if (crew) {
    try {
      const crewSceneId = crew[2] ? decodeURIComponent(crew[2]) : undefined;
      return { section: 'plans', workbench: true, productionId: decodeURIComponent(crew[1]!), page: 'crew',
        ...(crewSceneId ? { crewSceneId } : {}) };
    } catch { return undefined; }
  }
  const productionPage = productionRoot.exec(path)?.[0] === path ? /^\/(?:next\/)?(?:productions|produktionen)\/([^/]+)\/([^/]+)$/.exec(path) : undefined;
  if (productionPage) {
    try {
      const page = productionPages[productionPage[2] as keyof typeof productionPages]
        ?? legacyProductionPages[productionPage[2] as keyof typeof legacyProductionPages];
      if (!page) return undefined;
      return {
        section: 'plans', workbench: true, productionId: decodeURIComponent(productionPage[1]!),
        page,
      };
    } catch { return undefined; }
  }
  const next = /^\/(?:next\/)?(?:productions|produktionen)\/([^/]+)(?:\/(?:layouts|buehnenbilder)\/([^/]+))?$/.exec(path);
  if (next) {
    try {
      const productionId = decodeURIComponent(next[1]!);
      const sceneId = next[2] ? decodeURIComponent(next[2]) : undefined;
      return { section: 'plans', workbench: true, productionId, ...(sceneId ? { sceneId } : {}) };
    } catch { return undefined; }
  }
  const scene = /^\/(?:scenes|szenen)\/([^/]+)$/.exec(path);
  if (scene) {
    try { return { section: 'plans', workbench: true, sceneId: decodeURIComponent(scene[1]!) }; }
    catch { return undefined; }
  }
  const resource = /^\/(next\/)?(venues|spielstaetten|inventory|bestand|designer)(?:\/(.+))?$/.exec(path);
  if (resource) {
    const workbench = { workbench: true } as const;
    const [, , kind, path] = resource;
    if ((kind === 'inventory' || kind === 'bestand') && (!path || path === 'parts' || path === 'bauteile')) {
      return { section: 'bestand', ...workbench, ...(path ? { tab: 'parts' } : {}) };
    }
    const inventory = kind === 'inventory' || kind === 'bestand';
    const match = inventory ? /^(?:parts|bauteile)\/([^/]+)$/.exec(path ?? '')?.[1] : path;
    if (inventory && !match || match?.includes('/')) return undefined;
    try {
      const id = match ? decodeURIComponent(match) : undefined;
      if (kind === 'venues' || kind === 'spielstaetten') return { section: 'venues', ...workbench, ...(id ? { venueId: id } : {}) };
      if (inventory) return { section: 'bestand', ...workbench, ...(id ? { fromStock: true, partId: id } : {}), ...(id ? { tab: 'parts' as const } : {}) };
      return { section: 'designer', ...workbench, ...(id ? { partId: id } : {}) };
    } catch { return undefined; }
  }
  if (path === '/next/treasury' || path === '/next/theaterkasse') return { section: 'treasuryDemo' };
  if (path === '/konto') return { section: 'account' };
  if (path === '/verwaltung') return { section: 'admin' };
  if (path === '/hilfe') return { section: 'help' };
  const helpTopic = /^\/hilfe\/([^/]+)$/.exec(path);
  if (helpTopic) {
    try { return { section: 'help', topic: decodeURIComponent(helpTopic[1]!) }; }
    catch { return undefined; }
  }
  return undefined;
}

export function workspaceHash(location: WorkspaceLocation): string {
  if (location.section === 'plans' && 'workbench' in location) {
    const root = '#/next/productions';
    if (!location.productionId) return location.sceneId ? `#/scenes/${encodeURIComponent(location.sceneId)}` : root;
    const production = `${root}/${encodeURIComponent(location.productionId)}`;
    if (location.sceneId) return `${production}/layouts/${encodeURIComponent(location.sceneId)}`;
    if (location.page === 'crew') return `${production}/crew${location.crewSceneId ? `/${encodeURIComponent(location.crewSceneId)}` : ''}`;
    const page = Object.entries(productionPages).find(([, value]) => value === location.page);
    return page ? `${production}/${page[0]}` : production;
  }
  const prefix = '#/next';
  if (location.section === 'venues') {
    const path = `${prefix}/venues`;
    return location.venueId ? `${path}/${encodeURIComponent(location.venueId)}` : path;
  }
  if (location.section === 'bestand') return `${prefix}/inventory${location.tab === 'parts' ? '/parts' : ''}`;
  if (location.section === 'designer') {
    if (!location.partId) return `${prefix}/designer`;
    return `${prefix}/${location.fromStock ? 'inventory/parts' : 'designer'}/${encodeURIComponent(location.partId)}`;
  }
  if (location.section === 'treasuryDemo') return '#/next/treasury';
  if (location.section === 'account') return '#/account';
  if (location.section === 'admin') return '#/administration';
  if (location.section === 'help') {
    return 'topic' in location ? `#/help/${encodeURIComponent(location.topic)}` : '#/help';
  }
  return 'sceneId' in location ? `#/scenes/${encodeURIComponent(location.sceneId)}` : workspaceHash(workspaceHome());
}

export function writeWorkspaceLocation(location: WorkspaceLocation) {
  const next = workspaceHash(location);
  if (window.location.hash === next) return;
  window.location.hash = next;
}
