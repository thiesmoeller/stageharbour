/** Hash paths for workspace destinations (U02 / U07). Account entry routes stay in main.tsx. */

export type WorkspaceLocation =
  | { section: 'plans' }
  | WorkbenchLocation
  | { section: 'plans'; sceneId: string }
  | { section: 'venues'; venueId?: string; workbench?: true }
  | { section: 'bestand'; tab?: 'parts'; workbench?: true }
  | { section: 'designer'; partId?: string; fromStock?: true; workbench?: true }
  | { section: 'account' }
  | { section: 'admin' }
  | { section: 'help' }
  | { section: 'help'; topic: string };

const productionPages = { anpassungen: 'adaptations', pruefung: 'review', dokumente: 'documents' } as const;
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
  if (!path || path === '/' || path === '/produktionen') return workspaceHome();
  const nextRoot = '/next/produktionen';
  if (path === nextRoot) return { section: 'plans', workbench: true };
  const crew = /^\/next\/produktionen\/([^/]+)\/crew(?:\/([^/]+))?$/.exec(path);
  if (crew) {
    try {
      const crewSceneId = crew[2] ? decodeURIComponent(crew[2]) : undefined;
      return { section: 'plans', workbench: true, productionId: decodeURIComponent(crew[1]!), page: 'crew',
        ...(crewSceneId ? { crewSceneId } : {}) };
    } catch { return undefined; }
  }
  const productionPage = /^\/next\/produktionen\/([^/]+)\/(anpassungen|pruefung|dokumente)$/.exec(path);
  if (productionPage) {
    try {
      return {
        section: 'plans', workbench: true, productionId: decodeURIComponent(productionPage[1]!),
        page: productionPages[productionPage[2]! as keyof typeof productionPages],
      };
    } catch { return undefined; }
  }
  const next = /^\/next\/produktionen\/([^/]+)(?:\/buehnenbilder\/([^/]+))?$/.exec(path);
  if (next) {
    try {
      const productionId = decodeURIComponent(next[1]!);
      const sceneId = next[2] ? decodeURIComponent(next[2]) : undefined;
      return { section: 'plans', workbench: true, productionId, ...(sceneId ? { sceneId } : {}) };
    } catch { return undefined; }
  }
  const scene = /^\/szenen\/([^/]+)$/.exec(path);
  if (scene) {
    try { return { section: 'plans', workbench: true, sceneId: decodeURIComponent(scene[1]!) }; }
    catch { return undefined; }
  }
  const resource = /^\/(next\/)?(spielstaetten|bestand|designer)(?:\/(.+))?$/.exec(path);
  if (resource) {
    const workbench = { workbench: true } as const;
    const [, , kind, path] = resource;
    if (kind === 'bestand' && (!path || path === 'bauteile')) {
      return { section: 'bestand', ...workbench, ...(path ? { tab: 'parts' } : {}) };
    }
    const match = kind === 'bestand' ? /^bauteile\/([^/]+)$/.exec(path ?? '')?.[1] : path;
    if (kind === 'bestand' && !match || match?.includes('/')) return undefined;
    try {
      const id = match ? decodeURIComponent(match) : undefined;
      if (kind === 'spielstaetten') return { section: 'venues', ...workbench, ...(id ? { venueId: id } : {}) };
      return { section: 'designer', ...workbench, ...(id ? { partId: id } : {}), ...(kind === 'bestand' ? { fromStock: true } : {}) };
    } catch { return undefined; }
  }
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
    const root = '#/next/produktionen';
    if (!location.productionId) return location.sceneId ? `#/szenen/${encodeURIComponent(location.sceneId)}` : root;
    const production = `${root}/${encodeURIComponent(location.productionId)}`;
    if (location.sceneId) return `${production}/buehnenbilder/${encodeURIComponent(location.sceneId)}`;
    if (location.page === 'crew') return `${production}/crew${location.crewSceneId ? `/${encodeURIComponent(location.crewSceneId)}` : ''}`;
    const page = Object.entries(productionPages).find(([, value]) => value === location.page);
    return page ? `${production}/${page[0]}` : production;
  }
  const prefix = '#/next';
  if (location.section === 'venues') {
    const path = `${prefix}/spielstaetten`;
    return location.venueId ? `${path}/${encodeURIComponent(location.venueId)}` : path;
  }
  if (location.section === 'bestand') return `${prefix}/bestand${location.tab === 'parts' ? '/bauteile' : ''}`;
  if (location.section === 'designer') {
    if (!location.partId) return `${prefix}/designer`;
    return `${prefix}/${location.fromStock ? 'bestand/bauteile' : 'designer'}/${encodeURIComponent(location.partId)}`;
  }
  if (location.section === 'account') return '#/konto';
  if (location.section === 'admin') return '#/verwaltung';
  if (location.section === 'help') {
    return 'topic' in location ? `#/hilfe/${encodeURIComponent(location.topic)}` : '#/hilfe';
  }
  return 'sceneId' in location ? `#/szenen/${encodeURIComponent(location.sceneId)}` : workspaceHash(workspaceHome());
}

export function writeWorkspaceLocation(location: WorkspaceLocation) {
  const next = workspaceHash(location);
  if (window.location.hash === next) return;
  window.location.hash = next;
}
