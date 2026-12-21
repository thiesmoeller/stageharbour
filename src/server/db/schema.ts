import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, boolean, uuid, pgEnum, primaryKey, index, uniqueIndex, integer, bigserial, jsonb, foreignKey, check } from 'drizzle-orm/pg-core';
import type { ManagementRecord } from '../../shared/management.js';
import type { ConstructionSnapshot } from '../../shared/export.js';
import type { ConstructionPackage } from '../../shared/package.js';
import type { Layout, VenueGeometry } from '../../shared/layout.js';
import type { LeaseKind } from '../../shared/leases.js';
import type { PhysicalFinish } from '../../shared/surfaces.js';
import type { Opening } from '../../shared/wall-types.js';
import type { WallElementType } from '../../shared/wall-types.js';
import type { AssetDefinition } from '../../shared/assets.js';
import type { SurfaceDefinition } from '../../shared/surfaceRegistry.js';
import type { DocumentDraft } from '../../shared/exportDocument.js';
import type { PartDefinition, PartMaterial } from '../../shared/parts/definition.js';
import type { HolidayCalendar, ScheduleEvent, ScheduleMember } from '../../shared/schedule.js';
import type { RoyaltyTermsSnapshot, VenueTermsSnapshot } from '../../shared/gastspielPlanning.js';

const dates = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Better Auth's core tables. Membership is deliberately separate from identity.
export const user = pgTable('auth_user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  ...dates(),
});
export const session = pgTable('auth_session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  ...dates(),
}, table => [index('session_user_idx').on(table.userId)]);
export const account = pgTable('auth_account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  ...dates(),
}, table => [index('account_user_idx').on(table.userId), uniqueIndex('account_provider_idx').on(table.providerId, table.accountId)]);
export const verification = pgTable('auth_verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...dates(),
}, table => [index('verification_identifier_idx').on(table.identifier)]);
export const passkey = pgTable('auth_passkey', {
  id: text('id').primaryKey(),
  name: text('name'),
  publicKey: text('public_key').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  credentialID: text('credential_id').notNull(),
  counter: integer('counter').notNull(),
  deviceType: text('device_type').notNull(),
  backedUp: boolean('backed_up').notNull(),
  transports: text('transports'),
  createdAt: timestamp('created_at', { withTimezone: true }),
  aaguid: text('aaguid'),
}, table => [
  index('passkey_user_idx').on(table.userId),
  index('passkey_credential_idx').on(table.credentialID),
]);

export const workspace = pgTable('workspace', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  productName: text('product_name').notNull().default('StageHarbour'),
  tagline: text('tagline').notNull().default('GEMEINSAM THEATER MACHEN'),
  footerText: text('footer_text').notNull().default('Für die Bühne. Für die Menschen dahinter.'),
  logoStorageKey: text('logo_storage_key'),
  logoMediaType: text('logo_media_type'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
export const workspaceRole = pgEnum('workspace_role', ['administrator', 'editor', 'viewer']);
export const membership = pgTable('membership', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  role: workspaceRole('role').notNull(),
}, table => [primaryKey({ columns: [table.workspaceId, table.userId] }), index('membership_user_idx').on(table.userId)]);
export const invitation = pgTable('invitation', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  name: text('name').notNull(),
  role: workspaceRole('role').notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('invitation_workspace_id').on(table.workspaceId, table.id),
  uniqueIndex('invitation_token_hash').on(table.tokenHash),
  index('invitation_workspace_email_idx').on(table.workspaceId, table.email),
]);
export const passwordReset = pgTable('password_reset', {
  id: uuid('id').primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('password_reset_token_hash').on(table.tokenHash),
  index('password_reset_user_idx').on(table.userId),
]);

export const venue = pgTable('venue', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  name: text('name').notNull(),
}, t => [uniqueIndex('venue_workspace_id').on(t.workspaceId, t.id)]);
export const venueVersion = pgTable('venue_version', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull(), venueId: uuid('venue_id').notNull(),
  geometry: jsonb('geometry').notNull().$type<VenueGeometry>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('venue_version_workspace_id').on(t.workspaceId, t.id),
  foreignKey({ columns: [t.workspaceId, t.venueId], foreignColumns: [venue.workspaceId, venue.id] })]);
export const production = pgTable('production', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull().references(() => workspace.id), name: text('name').notNull(),
}, t => [uniqueIndex('production_workspace_id').on(t.workspaceId, t.id)]);
export const adaptation = pgTable('venue_adaptation', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull(),
  productionId: uuid('production_id').notNull(), venueVersionId: uuid('venue_version_id').notNull(),
}, t => [uniqueIndex('adaptation_workspace_id').on(t.workspaceId, t.id),
  foreignKey({ columns: [t.workspaceId, t.productionId], foreignColumns: [production.workspaceId, production.id] }),
  foreignKey({ columns: [t.workspaceId, t.venueVersionId], foreignColumns: [venueVersion.workspaceId, venueVersion.id] })]);
export const scene = pgTable('scene', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull(), adaptationId: uuid('adaptation_id').notNull(),
  name: text('name').notNull(), revision: integer('revision').notNull().default(0),
  layout: jsonb('layout').notNull().$type<Layout>(),
}, t => [index('scene_workspace_idx').on(t.workspaceId), uniqueIndex('scene_workspace_id').on(t.workspaceId, t.id),
  foreignKey({ columns: [t.workspaceId, t.adaptationId], foreignColumns: [adaptation.workspaceId, adaptation.id] })]);
export const inventoryAsset = pgTable('inventory_asset', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  name: text('name').notNull(), definition: jsonb('definition').notNull().$type<AssetDefinition>(),
  archived: boolean('archived').notNull().default(false),
}, t => [index('inventory_asset_workspace_idx').on(t.workspaceId)]);
export const assetFile = pgTable('asset_file', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  storageKey: text('storage_key').notNull(),
}, t => [index('asset_file_workspace_idx').on(t.workspaceId)]);
export const surfaceTextureFile = pgTable('surface_texture_file', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  mediaType: text('media_type').notNull().$type<'image/png' | 'image/jpeg' | 'image/webp'>(),
  originalName: text('original_name').notNull(),
  storageKey: text('storage_key').notNull(),
  pixelWidth: integer('pixel_width').notNull(),
  pixelHeight: integer('pixel_height').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('surface_texture_file_workspace_id').on(t.workspaceId, t.id)]);
export const surfaceDefinition = pgTable('surface_definition', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull(),
  productionId: uuid('production_id'),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  definition: jsonb('definition').notNull().$type<SurfaceDefinition>(),
  archived: boolean('archived').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('surface_definition_workspace_id').on(t.workspaceId, t.id),
  index('surface_definition_scope_idx').on(t.workspaceId, t.productionId, t.archived),
  foreignKey({ columns: [t.workspaceId, t.productionId], foreignColumns: [production.workspaceId, production.id] }),
]);
export const auditEvent = pgTable('audit_event', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  resourceId: text('resource_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('audit_workspace_created_idx').on(t.workspaceId, t.createdAt)]);
export const editingLease = pgTable('editing_lease', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  resourceKind: text('resource_kind').notNull().$type<LeaseKind>(),
  resourceId: uuid('resource_id').notNull(),
  holderUserId: text('holder_user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, t => [primaryKey({ columns: [t.workspaceId, t.resourceKind, t.resourceId] }),
  index('editing_lease_holder_idx').on(t.holderUserId), index('editing_lease_expiry_idx').on(t.expiresAt)]);
export const constructionExportStatus = pgEnum('construction_export_status', ['pending', 'ready', 'failed']);
export const constructionPlanRevision = pgTable('construction_plan_revision', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull(), sceneId: uuid('scene_id').notNull(),
  name: text('name').notNull(), scale: integer('scale').notNull(),
  status: constructionExportStatus('status').notNull(),
  snapshot: jsonb('snapshot').notNull().$type<ConstructionSnapshot>(),
  storageKey: text('storage_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('construction_plan_scene_idx').on(t.workspaceId, t.sceneId),
  uniqueIndex('construction_plan_workspace_id').on(t.workspaceId, t.id),
  foreignKey({ columns: [t.workspaceId, t.sceneId], foreignColumns: [scene.workspaceId, scene.id] })]);
export const constructionPackage = pgTable('construction_package', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull(), productionId: uuid('production_id').notNull(),
  name: text('name').notNull(), scale: integer('scale').notNull(),
  status: constructionExportStatus('status').notNull(),
  snapshot: jsonb('snapshot').notNull().$type<ConstructionPackage>(),
  storageKey: text('storage_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('construction_package_production_idx').on(t.workspaceId, t.productionId),
  uniqueIndex('construction_package_workspace_id').on(t.workspaceId, t.id),
  foreignKey({ columns: [t.workspaceId, t.productionId], foreignColumns: [production.workspaceId, production.id] })]);
export const exportPreparation = pgTable('export_preparation', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  kind: text('kind').notNull().$type<'scene' | 'package'>(),
  sceneId: uuid('scene_id'),
  productionId: uuid('production_id'),
  status: text('status').notNull().$type<'queued' | 'rendering' | 'ready' | 'failed' | 'cancelled' | 'issued' | 'expired'>(),
  revisionName: text('revision_name').notNull(),
  spec: jsonb('spec').notNull(),
  frozen: jsonb('frozen').notNull(),
  fingerprint: text('fingerprint').notNull(),
  manifest: jsonb('manifest'),
  storageKey: text('storage_key'),
  error: text('error'),
  stage: text('stage').notNull().default('queued'),
  pageCount: integer('page_count'),
  metrics: jsonb('metrics'),
  queuedAt: timestamp('queued_at', { withTimezone: true }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  issuedRevisionId: uuid('issued_revision_id'),
}, t => [index('export_preparation_workspace_idx').on(t.workspaceId, t.expiresAt)]);
export const documentDraft = pgTable('document_draft', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull(),
  productionId: uuid('production_id').notNull(),
  draft: jsonb('draft').notNull().$type<DocumentDraft>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('document_draft_workspace_production').on(t.workspaceId, t.productionId),
  foreignKey({ columns: [t.workspaceId, t.productionId], foreignColumns: [production.workspaceId, production.id], name: 'document_draft_production_fk' }).onDelete('cascade'),
]);
export const venueReference = pgTable('venue_reference', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  kind: text('kind').notNull().$type<'image' | 'pdf'>(),
  mediaType: text('media_type').notNull(),
  originalName: text('original_name').notNull(),
  storageKey: text('storage_key').notNull(),
  pageCount: integer('page_count'),
  pixelWidth: integer('pixel_width'),
  pixelHeight: integer('pixel_height'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('venue_reference_workspace_id').on(t.workspaceId, t.id)]);
export const inventoryWallType = pgTable('inventory_wall_type', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  definition: jsonb('definition').notNull().$type<WallElementType>(),
}, t => [uniqueIndex('inventory_wall_type_workspace_id').on(t.workspaceId, t.id)]);
export const inventoryPanel = pgTable('inventory_panel', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull(),
  typeId: uuid('type_id').notNull(), label: text('label').notNull(),
  available: boolean('available').notNull().default(true), note: text('note'),
  cutouts: jsonb('cutouts').$type<Opening[]>().notNull().default([]),
  currentFinish: jsonb('current_finish').$type<PhysicalFinish>(),
}, t => [
  uniqueIndex('inventory_panel_workspace_id').on(t.workspaceId, t.id),
  uniqueIndex('inventory_panel_workspace_label').on(t.workspaceId, t.label),
  index('inventory_panel_type_idx').on(t.workspaceId, t.typeId),
  foreignKey({ columns: [t.workspaceId, t.typeId], foreignColumns: [inventoryWallType.workspaceId, inventoryWallType.id] }),
]);
export const sceneTemplate = pgTable('scene_template', {
  id: uuid('id').primaryKey(), workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  name: text('name').notNull(),
  layout: jsonb('layout').notNull().$type<Layout>(),
  sourceSurfaces: jsonb('source_surfaces').notNull().$type<{ id: string; label: string }[]>(),
}, t => [
  uniqueIndex('scene_template_workspace_id').on(t.workspaceId, t.id),
  index('scene_template_workspace_idx').on(t.workspaceId),
]);

export const inventoryBallast = pgTable('inventory_ballast', {
  workspaceId: uuid('workspace_id').primaryKey().references(() => workspace.id),
  slabs: integer('slabs').notNull().default(0),
  straps: integer('straps').notNull().default(0),
});

/**
 * Part catalog. A part id is only unique inside its workspace: every workspace holds the starter
 * library under the same fixed ids, and library files carry ids from other installations.
 */
export const partDefinition = pgTable('part_definition', {
  id: uuid('id').notNull(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  name: text('name').notNull(),
  category: text('category').notNull(),
  latestRevision: integer('latest_revision').notNull(),
  favourite: boolean('favourite').notNull().default(false),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  ...dates(),
}, t => [
  primaryKey({ columns: [t.workspaceId, t.id] }),
  index('part_definition_workspace_idx').on(t.workspaceId, t.archivedAt),
  check('part_definition_latest_revision_positive', sql`${t.latestRevision} > 0`),
]);
/** Immutable: a trigger rejects every UPDATE. Saving a part inserts the next revision. */
export const partRevision = pgTable('part_revision', {
  workspaceId: uuid('workspace_id').notNull(),
  partId: uuid('part_id').notNull(),
  revision: integer('revision').notNull(),
  definition: jsonb('definition').notNull().$type<PartDefinition>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
}, t => [
  primaryKey({ columns: [t.workspaceId, t.partId, t.revision] }),
  foreignKey({ columns: [t.workspaceId, t.partId], foreignColumns: [partDefinition.workspaceId, partDefinition.id], name: 'part_revision_part_fk' }).onDelete('cascade'),
  check('part_revision_revision_positive', sql`${t.revision} > 0`),
]);
export const material = pgTable('material', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  key: text('key').notNull(),
  definition: jsonb('definition').notNull().$type<PartMaterial>(),
  ...dates(),
}, t => [primaryKey({ columns: [t.workspaceId, t.key] })]);
/** One labelled piece of one part variant. `variant_key` is '' for a part without variants. */
export const stockItem = pgTable('stock_item', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  label: text('label').notNull(),
  partId: uuid('part_id').notNull(),
  variantKey: text('variant_key').notNull().default(''),
  values: jsonb('values').notNull().default({}).$type<Record<string, number>>(),
  usable: boolean('usable').notNull().default(true),
  notes: text('notes'),
  cutouts: jsonb('cutouts').notNull().default([]).$type<Opening[]>(),
  finish: jsonb('finish').$type<PhysicalFinish>(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  ...dates(),
}, t => [
  uniqueIndex('stock_item_workspace_id').on(t.workspaceId, t.id),
  uniqueIndex('stock_item_workspace_label').on(t.workspaceId, t.label).where(sql`${t.archivedAt} is null`),
  index('stock_item_part_idx').on(t.workspaceId, t.partId),
  foreignKey({ columns: [t.workspaceId, t.partId], foreignColumns: [partDefinition.workspaceId, partDefinition.id], name: 'stock_item_part_fk' }),
]);
/** Counted stock of either a hardware material or a count-stocked part variant. */
export const stockCount = pgTable('stock_count', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id),
  materialKey: text('material_key'),
  partId: uuid('part_id'),
  variantKey: text('variant_key').notNull().default(''),
  quantity: integer('quantity').notNull().default(0),
  ...dates(),
}, t => [
  uniqueIndex('stock_count_workspace_id').on(t.workspaceId, t.id),
  uniqueIndex('stock_count_material').on(t.workspaceId, t.materialKey).where(sql`${t.materialKey} is not null`),
  uniqueIndex('stock_count_part_variant').on(t.workspaceId, t.partId, t.variantKey).where(sql`${t.partId} is not null`),
  foreignKey({ columns: [t.workspaceId, t.materialKey], foreignColumns: [material.workspaceId, material.key], name: 'stock_count_material_fk' }).onDelete('cascade'),
  foreignKey({ columns: [t.workspaceId, t.partId], foreignColumns: [partDefinition.workspaceId, partDefinition.id], name: 'stock_count_part_fk' }),
  check('stock_count_one_target', sql`(${t.materialKey} is not null) <> (${t.partId} is not null)`),
  check('stock_count_quantity_range', sql`${t.quantity} >= 0`),
]);

/** Workspace-wide theatre team schedule & member availability (optimistic concurrency via `version`). */
export const workspaceSchedule = pgTable('workspace_schedule', {
  workspaceId: uuid('workspace_id').primaryKey().references(() => workspace.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(0),
  members: jsonb('members').notNull().default([]).$type<ScheduleMember[]>(),
  events: jsonb('events').notNull().default([]).$type<ScheduleEvent[]>(),
  holidayCalendars: jsonb('holiday_calendars').notNull().default([]).$type<HolidayCalendar[]>(),
  updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  ...dates(),
}, t => [
  check('workspace_schedule_version_nonnegative', sql`${t.version} >= 0`),
]);

/** Revocable bearer tokens for read-only iCal/ICS calendar subscriptions (only SHA-256 hash is stored). */
export const scheduleFeedToken = pgTable('schedule_feed_token', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  tokenHash: text('token_hash').notNull(),
  includeUnavailable: boolean('include_unavailable').notNull().default(false),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('schedule_feed_token_hash_idx').on(t.tokenHash),
  index('schedule_feed_token_workspace_idx').on(t.workspaceId, t.revokedAt),
]);

/** Per-workspace two-way sync configuration for an optional external calendar instance. */
export const workspaceExternalCalendar = pgTable('workspace_external_calendar', {
  workspaceId: uuid('workspace_id').primaryKey().references(() => workspace.id, { onDelete: 'cascade' }),
  baseUrl: text('base_url').notNull(),
  tokenCiphertext: text('token_ciphertext').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastStatus: text('last_status').$type<'ok' | 'error'>(),
  lastError: text('last_error'),
  lastPulledCount: integer('last_pulled_count'),
  lastPushedCount: integer('last_pushed_count'),
  updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  ...dates(),
});

/** Typed record payloads with relational keys derived from the same data. */
export const managementRecord = pgTable('management_record', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  record: jsonb('record').notNull().$type<ManagementRecord>(),
  id: uuid('id').generatedAlwaysAs(sql`(record->>'id')::uuid`).notNull(),
  revision: integer('revision').generatedAlwaysAs(sql`(record->>'revision')::integer`).notNull(),
  userId: text('user_id').generatedAlwaysAs(sql`record->>'userId'`),
  productionId: uuid('production_id').generatedAlwaysAs(sql`(record->>'productionId')::uuid`),
  venueId: uuid('venue_id').generatedAlwaysAs(sql`(record->>'venueId')::uuid`),
  sceneId: uuid('scene_id').generatedAlwaysAs(sql`(record->>'sceneId')::uuid`),
  exportId: uuid('export_id').generatedAlwaysAs(sql`(record->>'exportId')::uuid`),
  partId: uuid('part_id').generatedAlwaysAs(sql`(record->>'partId')::uuid`),
  stockId: uuid('stock_id').generatedAlwaysAs(sql`(record->>'stockId')::uuid`),
  countId: uuid('count_id').generatedAlwaysAs(sql`(record->>'countId')::uuid`),
}, t => [
  primaryKey({ columns: [t.workspaceId, t.id] }),
  check('management_revision', sql`${t.revision} > 0`),
  foreignKey({ name: 'management_user', columns: [t.workspaceId, t.userId], foreignColumns: [membership.workspaceId, membership.userId] }).onDelete('cascade'),
  foreignKey({ name: 'management_production', columns: [t.workspaceId, t.productionId], foreignColumns: [production.workspaceId, production.id] }),
  foreignKey({ name: 'management_venue', columns: [t.workspaceId, t.venueId], foreignColumns: [venue.workspaceId, venue.id] }),
  foreignKey({ name: 'management_scene', columns: [t.workspaceId, t.sceneId], foreignColumns: [scene.workspaceId, scene.id] }),
  foreignKey({ name: 'management_export', columns: [t.workspaceId, t.exportId], foreignColumns: [constructionPlanRevision.workspaceId, constructionPlanRevision.id] }),
  foreignKey({ name: 'management_part', columns: [t.workspaceId, t.partId], foreignColumns: [partDefinition.workspaceId, partDefinition.id] }),
  foreignKey({ name: 'management_stock', columns: [t.workspaceId, t.stockId], foreignColumns: [stockItem.workspaceId, stockItem.id] }),
  foreignKey({ name: 'management_count', columns: [t.workspaceId, t.countId], foreignColumns: [stockCount.workspaceId, stockCount.id] }),
]);

export const managementLink = pgTable('management_link', {
  workspaceId: uuid('workspace_id').notNull(),
  sourceId: uuid('source_id').notNull(),
  targetId: uuid('target_id').notNull(),
}, t => [
  primaryKey({ columns: [t.workspaceId, t.sourceId, t.targetId] }),
  foreignKey({ name: 'management_source', columns: [t.workspaceId, t.sourceId], foreignColumns: [managementRecord.workspaceId, managementRecord.id] }).onDelete('cascade'),
  foreignKey({ name: 'management_target', columns: [t.workspaceId, t.targetId], foreignColumns: [managementRecord.workspaceId, managementRecord.id] }),
  index('management_target_idx').on(t.workspaceId, t.targetId),
]);

/** Revocable personal access tokens for MCP / external API access (only SHA-256 hash is stored). */
export const apiToken = pgTable('api_token', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  tokenPrefix: text('token_prefix').notNull(),
  tokenHash: text('token_hash').notNull(),
  scope: text('scope').notNull().$type<'read' | 'write'>().default('write'),
  financeScope: text('finance_scope').notNull().$type<'none' | 'read' | 'write'>().default('none'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('api_token_hash_idx').on(t.tokenHash),
  index('api_token_workspace_user_idx').on(t.workspaceId, t.userId, t.revokedAt),
  check('api_token_scope_valid', sql`${t.scope} in ('read', 'write')`),
  check('api_token_finance_scope_valid', sql`${t.financeScope} in ('none', 'read', 'write')`),
]);

/** Dynamically registered OAuth 2.1 clients for MCP (RFC 7591). */
export const oauthClient = pgTable('oauth_client', {
  clientId: text('client_id').primaryKey(),
  clientSecretHash: text('client_secret_hash'),
  clientName: text('client_name').notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method').notNull().default('none'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Single-use short-lived OAuth 2.1 PKCE authorization codes (SHA-256 hash stored). */
export const oauthAuthorizationCode = pgTable('oauth_authorization_code', {
  codeHash: text('code_hash').primaryKey(),
  clientId: text('client_id').notNull().references(() => oauthClient.clientId, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  scope: text('scope').notNull().$type<'read' | 'write'>().default('write'),
  financeScope: text('finance_scope').notNull().$type<'none' | 'read' | 'write'>().default('none'),
  codeChallenge: text('code_challenge').notNull(),
  resource: text('resource'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index('oauth_auth_code_expires_idx').on(t.expiresAt),
  check('oauth_auth_code_scope_valid', sql`${t.scope} in ('read', 'write')`),
  check('oauth_auth_code_finance_scope_valid', sql`${t.financeScope} in ('none', 'read', 'write')`),
]);

/** OAuth 2.1 access + refresh token pairs issued for MCP clients (only SHA-256 hashes stored). */
export const oauthToken = pgTable('oauth_token', {
  id: uuid('id').primaryKey(),
  clientId: text('client_id').notNull().references(() => oauthClient.clientId, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  scope: text('scope').notNull().$type<'read' | 'write'>().default('write'),
  financeScope: text('finance_scope').notNull().$type<'none' | 'read' | 'write'>().default('none'),
  accessTokenHash: text('access_token_hash').notNull(),
  refreshTokenHash: text('refresh_token_hash').notNull(),
  accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }).notNull(),
  refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }).notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('oauth_token_access_hash_idx').on(t.accessTokenHash),
  uniqueIndex('oauth_token_refresh_hash_idx').on(t.refreshTokenHash),
  index('oauth_token_workspace_user_idx').on(t.workspaceId, t.userId, t.revokedAt),
  check('oauth_token_scope_valid', sql`${t.scope} in ('read', 'write')`),
  check('oauth_token_finance_scope_valid', sql`${t.financeScope} in ('none', 'read', 'write')`),
]);

/** Integrated workspace group finance (hosted-only, audited, immutable ledger). */
export const financeRoleAssignment = pgTable('finance_role_assignment', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  financeRole: text('finance_role').notNull().$type<'none' | 'member' | 'treasurer' | 'auditor'>().default('none'),
  updatedByUserId: text('updated_by_user_id').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.workspaceId, t.userId] }),
  check('finance_role_valid', sql`${t.financeRole} in ('none', 'member', 'treasurer', 'auditor')`),
]);

export const financeSettings = pgTable('finance_settings', {
  workspaceId: uuid('workspace_id').primaryKey().references(() => workspace.id, { onDelete: 'cascade' }),
  currency: text('currency').notNull().$type<'EUR'>().default('EUR'),
  treasurerName: text('treasurer_name'),
  treasurerUserId: text('treasurer_user_id'),
  approvalThresholdCents: integer('approval_threshold_cents').notNull().default(5000),
  updatedByUserId: text('updated_by_user_id').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  check('finance_settings_currency_eur', sql`${t.currency} = 'EUR'`),
  check('finance_settings_threshold_nonneg', sql`${t.approvalThresholdCents} >= 0`),
]);

export const financeMemberDues = pgTable('finance_member_dues', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  userId: text('user_id'),
  scheduleMemberId: text('schedule_member_id'),
  monthlyCents: integer('monthly_cents').notNull().default(0),
  effectiveFrom: text('effective_from').notNull(),
  effectiveTo: text('effective_to'),
  notes: text('notes').notNull().default(''),
  active: boolean('active').notNull().default(true),
  ...dates(),
}, t => [
  uniqueIndex('finance_member_dues_ws_id').on(t.workspaceId, t.id),
  index('finance_member_dues_ws_idx').on(t.workspaceId, t.active),
  check('finance_member_dues_cents_nonneg', sql`${t.monthlyCents} >= 0`),
]);

export const financeRecurringCost = pgTable('finance_recurring_cost', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  payee: text('payee').notNull(),
  payerName: text('payer_name'),
  amountCents: integer('amount_cents').notNull(),
  interval: text('interval').notNull().$type<'monthly' | 'quarterly' | 'yearly'>().default('monthly'),
  effectiveFrom: text('effective_from').notNull(),
  effectiveTo: text('effective_to'),
  category: text('category').notNull().$type<'storage' | 'insurance' | 'software' | 'venue' | 'other'>().default('other'),
  notes: text('notes').notNull().default(''),
  active: boolean('active').notNull().default(true),
  ...dates(),
}, t => [
  uniqueIndex('finance_recurring_cost_ws_id').on(t.workspaceId, t.id),
  index('finance_recurring_cost_ws_idx').on(t.workspaceId, t.active),
  check('finance_recurring_cost_cents_pos', sql`${t.amountCents} > 0`),
  check('finance_recurring_cost_interval_valid', sql`${t.interval} in ('monthly', 'quarterly', 'yearly')`),
  check('finance_recurring_cost_category_valid', sql`${t.category} in ('storage', 'insurance', 'software', 'venue', 'other')`),
]);

export const financeReceipt = pgTable('finance_receipt', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  uploadedByUserId: text('uploaded_by_user_id').notNull(),
  filename: text('filename').notNull(),
  mediaType: text('media_type').notNull().$type<'application/pdf' | 'image/png' | 'image/jpeg'>(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  storageKey: text('storage_key').notNull(),
  encrypted: boolean('encrypted').notNull().default(false),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('finance_receipt_ws_id').on(t.workspaceId, t.id),
  index('finance_receipt_ws_created_idx').on(t.workspaceId, t.createdAt),
  check('finance_receipt_size_valid', sql`${t.sizeBytes} > 0 and ${t.sizeBytes} <= 10485760`),
  check('finance_receipt_media_valid', sql`${t.mediaType} in ('application/pdf', 'image/png', 'image/jpeg')`),
]);

export const financeEntry = pgTable('finance_entry', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  entryDate: text('entry_date').notNull(),
  kind: text('kind').notNull().$type<'dues' | 'recurring_cost' | 'reimbursement' | 'production_income' | 'production_expense' | 'settlement' | 'reversal'>(),
  direction: text('direction').notNull().$type<'in' | 'out'>(),
  amountCents: integer('amount_cents').notNull(),
  currency: text('currency').notNull().$type<'EUR'>().default('EUR'),
  description: text('description').notNull(),
  counterparty: text('counterparty'),
  periodMonth: text('period_month'),
  memberDuesId: uuid('member_dues_id'),
  recurringCostId: uuid('recurring_cost_id'),
  productionId: uuid('production_id'),
  receiptId: uuid('receipt_id'),
  reversesEntryId: uuid('reverses_entry_id'),
  status: text('status').notNull().$type<'pending_approval' | 'posted' | 'rejected'>(),
  submittedByUserId: text('submitted_by_user_id').notNull(),
  approvedByUserId: text('approved_by_user_id'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  rejectionReason: text('rejection_reason'),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('finance_entry_ws_id').on(t.workspaceId, t.id),
  uniqueIndex('finance_entry_reverses_unique').on(t.workspaceId, t.reversesEntryId).where(sql`${t.reversesEntryId} is not null`),
  index('finance_entry_ws_date_idx').on(t.workspaceId, t.entryDate, t.createdAt),
  index('finance_entry_ws_status_idx').on(t.workspaceId, t.status),
  index('finance_entry_ws_prod_idx').on(t.workspaceId, t.productionId),
  foreignKey({ name: 'finance_entry_member_dues_fk', columns: [t.workspaceId, t.memberDuesId], foreignColumns: [financeMemberDues.workspaceId, financeMemberDues.id] }),
  foreignKey({ name: 'finance_entry_recurring_fk', columns: [t.workspaceId, t.recurringCostId], foreignColumns: [financeRecurringCost.workspaceId, financeRecurringCost.id] }),
  foreignKey({ name: 'finance_entry_production_fk', columns: [t.workspaceId, t.productionId], foreignColumns: [production.workspaceId, production.id] }),
  foreignKey({ name: 'finance_entry_receipt_fk', columns: [t.workspaceId, t.receiptId], foreignColumns: [financeReceipt.workspaceId, financeReceipt.id] }),
  check('finance_entry_amount_pos', sql`${t.amountCents} > 0`),
  check('finance_entry_direction_valid', sql`${t.direction} in ('in', 'out')`),
  check('finance_entry_status_valid', sql`${t.status} in ('pending_approval', 'posted', 'rejected')`),
  check('finance_entry_kind_valid', sql`${t.kind} in ('dues', 'recurring_cost', 'reimbursement', 'production_income', 'production_expense', 'settlement', 'reversal')`),
]);

/** Append-only hash-chained audit trail for all finance writes and sensitive reads (receipts, exports). */
export const financeAuditEvent = pgTable('finance_audit_event', {
  seq: bigserial('seq', { mode: 'number' }).primaryKey(),
  id: uuid('id').notNull().unique(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  actorUserId: text('actor_user_id').notNull(),
  authChannel: text('auth_channel').notNull().$type<'session' | 'mcp_pat' | 'mcp_oauth'>(),
  tokenId: uuid('token_id'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  summary: text('summary').notNull(),
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  prevHash: text('prev_hash').notNull(),
  entryHash: text('entry_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index('finance_audit_ws_seq_idx').on(t.workspaceId, t.seq),
  check('finance_audit_channel_valid', sql`${t.authChannel} in ('session', 'mcp_pat', 'mcp_oauth')`),
]);

/** Per-venue financial conditions (rent, split, guarantee, tech hours, optional maxSeats override). */
export const venueFinancialConditions = pgTable('venue_financial_conditions', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  venueId: uuid('venue_id').notNull(),
  maxSeatsOverride: integer('max_seats_override'),
  terms: jsonb('terms').$type<VenueTermsSnapshot>().notNull(),
  notes: text('notes').notNull().default(''),
  updatedByUserId: text('updated_by_user_id').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.workspaceId, t.venueId] }),
  foreignKey({ name: 'venue_fin_cond_venue_fk', columns: [t.workspaceId, t.venueId], foreignColumns: [venue.workspaceId, venue.id] }).onDelete('cascade'),
  check('venue_fin_cond_seats_pos', sql`${t.maxSeatsOverride} is null or (${t.maxSeatsOverride} >= 1 and ${t.maxSeatsOverride} <= 20000)`),
]);

/** Per-production text rights / Tantiemen terms (e.g. 10% of gross ticket sales, min 75 EUR/show). */
export const productionRoyaltyTerms = pgTable('production_royalty_terms', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  productionId: uuid('production_id').notNull(),
  royalty: jsonb('royalty').$type<RoyaltyTermsSnapshot>().notNull(),
  notes: text('notes').notNull().default(''),
  updatedByUserId: text('updated_by_user_id').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ columns: [t.workspaceId, t.productionId] }),
  foreignKey({ name: 'prod_royalty_prod_fk', columns: [t.workspaceId, t.productionId], foreignColumns: [production.workspaceId, production.id] }).onDelete('cascade'),
]);

/** Saved Gastspiel financial planning scenarios per production & venue. */
export const gastspielScenario = pgTable('gastspiel_scenario', {
  id: uuid('id').primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspace.id, { onDelete: 'cascade' }),
  productionId: uuid('production_id').notNull(),
  venueId: uuid('venue_id'),
  venueName: text('venue_name').notNull(),
  title: text('title').notNull(),
  status: text('status').notNull().$type<'draft' | 'evaluating' | 'viable' | 'declined' | 'confirmed'>().default('evaluating'),
  performancesCount: integer('performances_count').notNull().default(1),
  rentalDays: integer('rental_days').notNull().default(1),
  maxSeats: integer('max_seats').notNull(),
  complimentarySeatsPerShow: integer('complimentary_seats_per_show').notNull().default(0),
  expectedPaidPerShow: integer('expected_paid_per_show').notNull(),
  ticketPriceCents: integer('ticket_price_cents').notNull(),
  terms: jsonb('terms').$type<VenueTermsSnapshot>().notNull(),
  royalty: jsonb('royalty').$type<RoyaltyTermsSnapshot>().notNull(),
  transportCents: integer('transport_cents').notNull().default(0),
  extraCostsCents: integer('extra_costs_cents').notNull().default(0),
  notes: text('notes').notNull().default(''),
  updatedByUserId: text('updated_by_user_id').notNull(),
  ...dates(),
}, t => [
  index('gastspiel_scenario_ws_prod_idx').on(t.workspaceId, t.productionId),
  foreignKey({ name: 'gastspiel_prod_fk', columns: [t.workspaceId, t.productionId], foreignColumns: [production.workspaceId, production.id] }).onDelete('cascade'),
  foreignKey({ name: 'gastspiel_venue_fk', columns: [t.workspaceId, t.venueId], foreignColumns: [venue.workspaceId, venue.id] }).onDelete('set null'),
  check('gastspiel_status_valid', sql`${t.status} in ('draft', 'evaluating', 'viable', 'declined', 'confirmed')`),
  check('gastspiel_seats_pos', sql`${t.maxSeats} >= 1 and ${t.maxSeats} <= 20000`),
]);

