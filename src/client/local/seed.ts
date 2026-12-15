import { DEFAULT_BRANDING } from '../../shared/contracts.js';
import { EMPTY_BALLAST_STOCK } from '../../shared/ballast.js';
import { groupWallType } from '../../shared/inventory.js';
import { STARTER_PART_IDS } from '../../shared/parts/starter/index.js';
import { addDaysIso } from '../../shared/schedule.js';
import { emptyCatalog, ensureStarterCatalog } from './catalog.js';
import { SNAPSHOT_SCHEMA_VERSION, type LocalSnapshot } from './snapshot.js';

/** Stable demo IDs so local mode and tests can address the same rows. */
export const LOCAL_SEED_IDS = {
  workspace: 'a1000000-0000-4000-8000-000000000001',
  venue: 'a2000000-0000-4000-8000-000000000001',
  venueVersion: 'a3000000-0000-4000-8000-000000000001',
  production: 'a4000000-0000-4000-8000-000000000001',
  scene: 'a5000000-0000-4000-8000-000000000001',
  wall1: 'a6000000-0000-4000-8000-000000000001',
  wall2: 'a6000000-0000-4000-8000-000000000002',
  wall3: 'a6000000-0000-4000-8000-000000000003',
  typePlain: 'a7000000-0000-4000-8000-000000000001',
  typeDoor: 'a7000000-0000-4000-8000-000000000002',
  openingDoor: 'a8000000-0000-4000-8000-000000000001',
  panelPlain: 'a9000000-0000-4000-8000-000000000001',
  panelDoor: 'a9000000-0000-4000-8000-000000000002',
  personDemo: 'aa000000-0000-4000-8000-000000000001',
  personTech: 'aa000000-0000-4000-8000-000000000002',
  grantDemo: 'aa000000-0000-4000-8000-000000000011',
  grantTech: 'aa000000-0000-4000-8000-000000000012',
  taskWalls: 'aa000000-0000-4000-8000-000000000021',
  taskLight: 'aa000000-0000-4000-8000-000000000022',
  sessionBuild: 'aa000000-0000-4000-8000-000000000031',
} as const;

export function createSeedSnapshot(): LocalSnapshot {
  const plainType = groupWallType('plain', LOCAL_SEED_IDS.typePlain);
  const doorType = groupWallType('doorLeft', LOCAL_SEED_IDS.typeDoor, LOCAL_SEED_IDS.openingDoor);
  const venueGeometry = {
    schemaVersion: 1 as const,
    width: 8000,
    depth: 6000,
  };
  const now = new Date();
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now);
  const buildDay = addDaysIso(today, 4);
  const wallsDue = addDaysIso(today, 5);
  const lightDue = addDaysIso(today, 10);
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    savedAt: now.toISOString(),
    user: {
      id: 'local-user',
      name: 'Demo-Nutzer',
      email: 'demo@local.test',
    },
    workspace: {
      id: LOCAL_SEED_IDS.workspace,
      name: 'Beispiel-Theatergruppe',
      role: 'administrator',
    },
    branding: { ...DEFAULT_BRANDING },
    productions: [{ id: LOCAL_SEED_IDS.production, name: 'Beispielproduktion' }],
    venues: [{ id: LOCAL_SEED_IDS.venue, name: 'Beispielsaal' }],
    venueVersions: [{
      id: LOCAL_SEED_IDS.venueVersion,
      venueId: LOCAL_SEED_IDS.venue,
      geometry: venueGeometry,
      createdAt: '2024-01-01T00:00:00.000Z',
    }],
    scenes: [{
      id: LOCAL_SEED_IDS.scene,
      name: 'Bühnenbild 1',
      productionId: LOCAL_SEED_IDS.production,
      venueVersionId: LOCAL_SEED_IDS.venueVersion,
      revision: 0,
      lease: null,
      layout: {
        schemaVersion: 2,
        objects: [
          { id: LOCAL_SEED_IDS.wall1, label: 'Wand', part: { id: STARTER_PART_IDS.wall, revision: 3 }, variant: 'plain', values: { B: 1200, H: 2400, D: 33 }, x: 2000, y: 2000, rotation: 0 },
          { id: LOCAL_SEED_IDS.wall2, label: 'Wand', part: { id: STARTER_PART_IDS.wall, revision: 3 }, variant: 'plain', values: { B: 1200, H: 2400, D: 33 }, x: 3200, y: 2000, rotation: 0 },
          { id: LOCAL_SEED_IDS.wall3, label: 'Wand', part: { id: STARTER_PART_IDS.wall, revision: 3 }, variant: 'plain', values: { B: 1200, H: 2400, D: 33 }, x: 4400, y: 2000, rotation: 90 },
        ],
        joints: [],
      },
    }],
    inventory: {
      ballast: EMPTY_BALLAST_STOCK,
      lease: null,
      types: [plainType, doorType],
      panels: [
        {
          id: LOCAL_SEED_IDS.panelPlain,
          label: 'G-01',
          typeId: plainType.id,
          available: true,
          note: null,
          type: plainType,
        },
        {
          id: LOCAL_SEED_IDS.panelDoor,
          label: 'T-01',
          typeId: doorType.id,
          available: true,
          note: null,
          type: doorType,
        },
      ],
    },
    documentDrafts: {},
    sceneTemplates: [],
    catalog: ensureStarterCatalog(emptyCatalog(), now),
    assets: [],
    surfaces: [],
    members: [
      { userId: 'local-user', name: 'Demo-Nutzer', email: 'demo@local.test', role: 'administrator' },
      { userId: 'local-editor', name: 'Alex Technik', email: 'alex@local.test', role: 'editor' },
      { userId: 'local-viewer', name: 'Sam Bühne', email: 'sam@local.test', role: 'viewer' },
    ],
    management: [
      { id: LOCAL_SEED_IDS.personDemo, revision: 1, kind: 'person', name: 'Demo-Nutzer', skills: ['Bühnenbau', 'Technik'] },
      { id: LOCAL_SEED_IDS.personTech, revision: 1, kind: 'person', name: 'Alex Technik', skills: ['Licht', 'Ton'] },
      { id: LOCAL_SEED_IDS.grantDemo, revision: 1, kind: 'grant', userId: 'local-user', personId: LOCAL_SEED_IDS.personDemo, participate: true, coordinate: true },
      { id: LOCAL_SEED_IDS.grantTech, revision: 1, kind: 'grant', userId: 'local-editor', personId: LOCAL_SEED_IDS.personTech, participate: true, coordinate: false },
      {
        id: LOCAL_SEED_IDS.taskWalls, revision: 1, kind: 'task', productionId: LOCAL_SEED_IDS.production,
        title: 'Bühnenwände für Probeaufbau prüfen', department: 'construction', state: 'open',
        ownerId: LOCAL_SEED_IDS.personDemo, contributors: [], effortHours: 3, due: wallsDue,
        requires: [], notes: 'Verbindungsbeschläge und Stützdreiecke vor dem Bautag kontrollieren.',
        criteria: 'Alle drei Wandelemente stehen standsicher im Grundriss.', waitingReason: '', fixed: false,
        documents: [],
      },
      {
        id: LOCAL_SEED_IDS.taskLight, revision: 1, kind: 'task', productionId: LOCAL_SEED_IDS.production,
        title: 'Lichtplan mit Technik abstimmen', department: 'technical', state: 'active',
        ownerId: LOCAL_SEED_IDS.personDemo, contributors: [LOCAL_SEED_IDS.personTech], effortHours: 2, due: lightDue,
        requires: [], notes: 'Scheinwerferpositionen an der vorderen Traverse abgleichen.',
        criteria: 'Lichtstimmung für Szene 1 bestätigt.', waitingReason: '', fixed: false,
        documents: [],
      },
      {
        id: LOCAL_SEED_IDS.sessionBuild, revision: 1, kind: 'session', productionId: LOCAL_SEED_IDS.production,
        title: 'Bautag · Bühnenwände', type: 'workshop', allDay: false,
        start: `${buildDay}T10:00:00`, end: `${buildDay}T15:00:00`,
        location: 'Werkstatt / Beispielsaal', resourceIds: [], taskIds: [LOCAL_SEED_IDS.taskWalls],
        skills: ['Bühnenbau'], headcount: 3, notes: 'Akkuschrauber und Arbeitshandschuhe mitbringen.',
        invitations: [
          { personId: LOCAL_SEED_IDS.personDemo, reply: 'invited' },
          { personId: LOCAL_SEED_IDS.personTech, reply: 'confirmed' },
        ],
      },
    ],
  };
}
