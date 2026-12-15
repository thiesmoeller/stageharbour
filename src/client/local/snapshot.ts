import { z } from 'zod';
import { schedulePayloadSchema, type SchedulePayload } from '../../shared/schedule.js';
import { managementRecordSchema, type ManagementRecord } from '../../shared/management.js';
import { validateManagement, type ManagementReferences } from '../../shared/managementRules.js';
import { assetListSchema, type Asset } from '../../shared/assets.js';
import { brandingSchema, membersSchema, roleSchema, type Branding, type Member } from '../../shared/contracts.js';
import { surfaceListSchema, type SurfaceRecord } from '../../shared/surfaceRegistry.js';
import { documentDraftSchema, type DocumentDraft } from '../../shared/exportDocument.js';
import { inventorySchema, type Inventory } from '../../shared/inventory.js';
import { layoutSchema, sceneTemplateSchema, venueGeometrySchema, type Layout, type SceneTemplate, type VenueGeometry } from '../../shared/layout.js';
import { migrateLayout } from '../../shared/layoutMigrate.js';
import { createLayoutPartIndex } from '../../shared/layoutObjects.js';
import { leaseHolderSchema, type LeaseHolder } from '../../shared/leases.js';
import { ensureStarterCatalog, emptyCatalog, localCatalogSchema, type LocalCatalog } from './catalog.js';

/** Version 2 added the part catalog and 3 adds operational production records. */
export const SNAPSHOT_SCHEMA_VERSION = 3 as const;

export type LocalUser = { id: string; name: string; email: string };
export type LocalWorkspace = { id: string; name: string; role: z.infer<typeof roleSchema> };
export type LocalProduction = { id: string; name: string };
export type LocalVenue = { id: string; name: string };
export type LocalVenueVersion = {
  id: string;
  venueId: string;
  geometry: VenueGeometry;
  createdAt: string;
};
export type LocalScene = {
  id: string;
  name: string;
  productionId: string;
  venueVersionId: string;
  revision: number;
  layout: Layout;
  lease: LeaseHolder | null;
};
export type LocalInventory = Inventory;

export type LocalSnapshot = {
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  savedAt: string;
  user: LocalUser;
  workspace: LocalWorkspace;
  branding: Branding;
  productions: LocalProduction[];
  scenes: LocalScene[];
  venues: LocalVenue[];
  venueVersions: LocalVenueVersion[];
  inventory: LocalInventory;
  documentDrafts: Record<string, DocumentDraft>;
  sceneTemplates: SceneTemplate[];
  catalog: LocalCatalog;
  assets: Asset[];
  surfaces: SurfaceRecord[];
  schedule?: SchedulePayload;
  management: ManagementRecord[];
  members?: Member[];
};

const localUserSchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  email: z.email(),
});

const localWorkspaceSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  role: roleSchema,
});

const localProductionSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(120),
});

const localVenueSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(120),
});

const localVenueVersionSchema = z.strictObject({
  id: z.uuid(),
  venueId: z.uuid(),
  geometry: venueGeometrySchema,
  createdAt: z.string().datetime(),
});

const localSceneSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  productionId: z.uuid(),
  venueVersionId: z.uuid(),
  revision: z.number().int().nonnegative(),
  layout: layoutSchema,
  lease: leaseHolderSchema.nullable(),
});

export const localSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(SNAPSHOT_SCHEMA_VERSION),
  savedAt: z.string().datetime(),
  user: localUserSchema,
  workspace: localWorkspaceSchema,
  branding: brandingSchema,
  productions: z.array(localProductionSchema),
  scenes: z.array(localSceneSchema),
  venues: z.array(localVenueSchema),
  venueVersions: z.array(localVenueVersionSchema),
  inventory: inventorySchema,
  documentDrafts: z.record(z.uuid(), documentDraftSchema),
  sceneTemplates: z.array(sceneTemplateSchema),
  catalog: localCatalogSchema,
  assets: assetListSchema.default([]),
  surfaces: surfaceListSchema.default([]),
  schedule: schedulePayloadSchema.optional(),
  management: z.array(managementRecordSchema),
  members: membersSchema.optional(),
});

/** Files and stored snapshots get the catalog first, then every persisted play layout is upgraded once. */
function upgradeSnapshot(data: unknown): unknown {
  if (typeof data !== 'object' || data === null) return data;
  const old = data as Record<string, unknown>;
  if (old.schemaVersion !== 1 && old.schemaVersion !== 2 && old.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) return data;
  const savedAt = typeof old.savedAt === 'string' && !Number.isNaN(Date.parse(old.savedAt)) ? new Date(old.savedAt) : new Date();
  const catalog = ensureStarterCatalog(
    old.schemaVersion === 1 ? emptyCatalog() : localCatalogSchema.parse(old.catalog),
    savedAt,
  );
  const index = createLayoutPartIndex({
    parts: catalog.revisions.map(item => item.definition),
    materials: catalog.materials,
  });
  const scenes = Array.isArray(old.scenes)
    ? old.scenes.map(item => {
      if (typeof item !== 'object' || item === null) return item;
      const scene = item as Record<string, unknown>;
      return { ...scene, layout: migrateLayout(scene.layout, index) };
    })
    : old.scenes;
  const sceneTemplates = Array.isArray(old.sceneTemplates)
    ? old.sceneTemplates.map(item => {
      if (typeof item !== 'object' || item === null) return item;
      const template = item as Record<string, unknown>;
      return { ...template, layout: migrateLayout(template.layout, index) };
    })
    : old.sceneTemplates;
  return {
    ...old,
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    management: old.schemaVersion === SNAPSHOT_SCHEMA_VERSION ? old.management : [],
    catalog,
    scenes,
    sceneTemplates,
    assets: Array.isArray(old.assets) ? old.assets : [],
    surfaces: Array.isArray(old.surfaces) ? old.surfaces : [],
  };
}

export function parseSnapshot(data: unknown): LocalSnapshot {
  const parsed = localSnapshotSchema.parse(upgradeSnapshot(data));
  if (parsed.management.length) validateManagement(parsed.management, localManagementReferences(parsed));
  return parsed;
}

export function snapshotMembers(snapshot: LocalSnapshot): Member[] {
  if (snapshot.members?.length) return snapshot.members;
  return [{
    userId: snapshot.user.id,
    name: snapshot.user.name,
    email: snapshot.user.email,
    role: snapshot.workspace.role,
  }];
}

export function localManagementReferences(snapshot: LocalSnapshot): ManagementReferences {
  const ids = (rows: {id: string}[]) => new Set(rows.map(row => row.id));
  return {
    accounts: snapshotMembers(snapshot).map(member => ({ id: member.userId, name: member.name })),
    calendar: ids(snapshot.schedule?.members ?? []),
    productions: ids(snapshot.productions),
    venues: ids(snapshot.venues),
    scenes: new Map(snapshot.scenes.map(row => [row.id, row])),
    exports: new Map(), // Issued PDFs are available on the server only.
    parts: ids(snapshot.catalog.parts),
    items: new Map(snapshot.catalog.stockItems.map(row => [row.id, row.partId])),
    counts: ids(snapshot.catalog.stockCounts),
  };
}

export function serializeSnapshot(store: LocalSnapshot): LocalSnapshot {
  return parseSnapshot({
    ...store,
    savedAt: new Date().toISOString(),
  });
}
