/** Hash paths for workspace destinations (U02 / U07). Account entry routes stay in main.tsx. */

export type WorkspaceLocation =
  | { section: 'plans' }
  | WorkbenchLocation
  | { section: 'plans'; sceneId: string }
  | { section: 'venues'; venueId?: string; workbench?: true }
  | { section: 'bestand'; tab?: 'parts'; workbench?: true }
  | { section: 'designer'; partId?: string; fromStock?: true; workbench?: true }
  | { section: 'schedule' }
  | { section: 'myWork' }
  | { section: 'finance' }
  | { section: 'treasuryDemo' }
  | { section: 'account' }
  | { section: 'admin' }
  | { section: 'help' }
  | { section: 'help'; topic: string };

export const managementTabs = ['overview','tasks','sessions','mine','tour','procurement','templates','people','transfer'] as const;
export type ManagementTab = typeof managementTabs[number];
const productionPages = { management: 'management', adaptations: 'adaptations', review: 'review', documents: 'documents', planning: 'planning' } as const;
const legacyProductionPages = { anpassungen: 'adaptations', pruefung: 'review', dokumente: 'documents', planung: 'planning' } as const;
export type ProductionPage = typeof productionPages[keyof typeof productionPages];

export type WorkbenchLocation = { section: 'plans'; workbench: true } & (
  | { productionId?: never; sceneId?: never; page?: never }
  | { productionId?: never; sceneId: string; page?: never }
  | { productionId: string; sceneId?: string; page?: never }
  | { productionId: string; sceneId?: never; page: ProductionPage; tab?: ManagementTab; focusId?: string }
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
  if (path === '/next/my-work') return { section: 'myWork' };
  const managed = /^\/(?:next\/)?productions\/([^/]+)\/management\/([^/]+)(?:\/([^/]+))?$/.exec(path);
  if (managed) {
    const tab = managementTabs.find(key => key === managed[2]);
    if (!tab) return undefined;
    try {
      return { section: 'plans', workbench: true, productionId: decodeURIComponent(managed[1]!), page: 'management', tab,
        ...(managed[3] ? { focusId: decodeURIComponent(managed[3]) } : {}) };
    } catch { return undefined; }
  }
  const crew = /^\/(?:next\/)?(?:productions|produktionen)\/([^/]+)\/crew(?:\/([^/]+))?$/.exec(path);
  if (crew) {
    try {
      const crewSceneId = crew[2] ? decodeURIComponent(crew[2]) : undefined;
      return { section: 'plans', workbench: true, productionId: decodeURIComponent(crew[1]!), page: 'crew',
        ...(crewSceneId ? { crewSceneId } : {}) };
    } catch { return undefined; }
  }
  const productionPage = /^\/(?:next\/)?(?:productions|produktionen)\/([^/]+)\/([^/]+)$/.exec(path);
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
    const [, , kind, rest] = resource;
    const inventory = kind === 'inventory' || kind === 'bestand';
    if (inventory && (!rest || rest === 'parts' || rest === 'bauteile')) {
      return { section: 'bestand', ...workbench, ...(rest ? { tab: 'parts' } : {}) };
    }
    const match = inventory ? /^(?:parts|bauteile)\/([^/]+)$/.exec(rest ?? '')?.[1] : rest;
    if (inventory && !match || match?.includes('/')) return undefined;
    try {
      const id = match ? decodeURIComponent(match) : undefined;
      if (kind === 'venues' || kind === 'spielstaetten') return { section: 'venues', ...workbench, ...(id ? { venueId: id } : {}) };
      return { section: 'designer', ...workbench, ...(id ? { partId: id } : {}), ...(inventory ? { fromStock: true } : {}) };
    } catch { return undefined; }
  }
  if (path === '/next/schedule' || path === '/next/termine') return { section: 'schedule' };
  if (path === '/next/finance' || path === '/next/finanzen') return { section: 'finance' };
  if (path === '/next/treasury' || path === '/next/theaterkasse') return { section: 'treasuryDemo' };
  if (path === '/account' || path === '/konto') return { section: 'account' };
  if (path === '/administration' || path === '/verwaltung') return { section: 'admin' };
  if (path === '/help' || path === '/hilfe') return { section: 'help' };
  const helpTopic = /^\/(?:help|hilfe)\/([^/]+)$/.exec(path);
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
    if (location.page === 'management' && location.tab) {
      return `${production}/management/${location.tab}${location.focusId ? '/' + encodeURIComponent(location.focusId) : ''}`;
    }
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
  if (location.section === 'myWork') return '#/next/my-work';
  if (location.section === 'schedule') return '#/next/schedule';
  if (location.section === 'finance') return '#/next/finance';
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
