import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, count, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { venueGeometrySchema, type VenueGeometry } from '../../shared/layout.js';
import type { Database } from '../db/connection.js';
import {
  adaptation, assetFile, auditEvent, constructionPackage, constructionPlanRevision, documentDraft,
  editingLease, exportPreparation, inventoryAsset, inventoryBallast, inventoryPanel, inventoryWallType,
  managementLink, managementRecord, material, partDefinition, partRevision, production, scene,
  sceneTemplate, scheduleFeedToken, stockCount, stockItem, surfaceDefinition, surfaceTextureFile,
  venue, venueReference, venueVersion, workspaceSchedule,
} from '../db/schema.js';
import type { FileStorage } from '../exports/storage.js';

const bundleSchema = z.strictObject({
  schemaVersion: z.literal(1),
  exportedAt: z.string().min(1),
  sourceWorkspaceId: z.uuid(),
  venues: z.array(z.strictObject({
    id: z.uuid(),
    name: z.string().min(1).max(200),
    versions: z.array(z.strictObject({
      id: z.uuid(),
      createdAt: z.string().min(1),
      geometry: z.unknown(),
    })).min(1),
  })),
  references: z.array(z.strictObject({
    id: z.uuid(),
    kind: z.enum(['image', 'pdf']),
    mediaType: z.string().min(1),
    originalName: z.string().min(1),
    pageCount: z.number().int().positive().nullable().optional(),
    pixelWidth: z.number().int().positive().nullable().optional(),
    pixelHeight: z.number().int().positive().nullable().optional(),
    createdAt: z.string().min(1),
    /** Relative path under the bundle `files/` directory. */
    file: z.string().min(1),
  })),
});
export type VenueBundle = z.infer<typeof bundleSchema>;

export type VenueBundleFiles = Map<string, Buffer>;

function storageKeyFor(workspaceId: string, fileId: string) {
  return `${workspaceId}/venue-references/${fileId}`;
}

function parseGeometry(value: unknown): VenueGeometry {
  return venueGeometrySchema.parse(value);
}

/** Collect Spielstätten, every version and every underlay file for one workspace. */
export async function exportVenueBundle(
  db: Database, storage: FileStorage, workspaceId: string,
): Promise<VenueBundle & { files: VenueBundleFiles }> {
  const venues = await db.select().from(venue).where(eq(venue.workspaceId, workspaceId)).orderBy(venue.name);
  const versions = await db.select().from(venueVersion).where(eq(venueVersion.workspaceId, workspaceId));
  const references = await db.select().from(venueReference).where(eq(venueReference.workspaceId, workspaceId));
  const byVenue = new Map(venues.map(row => [row.id, [] as typeof versions]));
  for (const row of versions) {
    const list = byVenue.get(row.venueId);
    if (!list) throw new Error(`Venue version ${row.id} references missing venue ${row.venueId}`);
    list.push(row);
  }
  const files: VenueBundleFiles = new Map();
  const packedReferences: VenueBundle['references'] = [];
  for (const row of references) {
    const relative = `${row.id}${extensionFor(row.mediaType, row.originalName)}`;
    files.set(relative, await storage.get(row.storageKey));
    packedReferences.push({
      id: row.id,
      kind: row.kind,
      mediaType: row.mediaType,
      originalName: row.originalName,
      pageCount: row.pageCount,
      pixelWidth: row.pixelWidth,
      pixelHeight: row.pixelHeight,
      createdAt: row.createdAt.toISOString(),
      file: relative,
    });
  }
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    sourceWorkspaceId: workspaceId,
    venues: venues.map(row => {
      const list = byVenue.get(row.id) ?? [];
      if (!list.length) throw new Error(`Venue ${row.id} (${row.name}) has no versions`);
      return {
        id: row.id,
        name: row.name,
        versions: list
          .slice()
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map(version => ({
            id: version.id,
            createdAt: version.createdAt.toISOString(),
            geometry: parseGeometry(version.geometry),
          })),
      };
    }),
    references: packedReferences,
    files,
  };
}

function extensionFor(mediaType: string, originalName: string) {
  if (mediaType === 'application/pdf' || originalName.toLowerCase().endsWith('.pdf')) return '.pdf';
  if (mediaType === 'image/jpeg' || originalName.toLowerCase().endsWith('.jpg') || originalName.toLowerCase().endsWith('.jpeg')) {
    return '.jpg';
  }
  if (mediaType === 'image/webp') return '.webp';
  return '.png';
}

/** Write a portable directory: `manifest.json` plus `files/…`. */
export async function writeVenueBundle(directory: string, bundle: VenueBundle & { files: VenueBundleFiles }) {
  const { files, ...manifest } = bundle;
  await mkdir(join(directory, 'files'), { recursive: true });
  await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const [relative, bytes] of files) {
    await writeFile(join(directory, 'files', relative), bytes);
  }
}

/** Read a directory written by `writeVenueBundle`. */
export async function readVenueBundle(directory: string): Promise<VenueBundle & { files: VenueBundleFiles }> {
  const manifest = bundleSchema.parse(JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')));
  const files: VenueBundleFiles = new Map();
  for (const reference of manifest.references) {
    files.set(reference.file, await readFile(join(directory, 'files', reference.file)));
  }
  return { ...manifest, files };
}

/**
 * Insert exported Spielstätten into the target workspace. Ids are preserved so
 * `geometry.trace.fileId` keeps pointing at the underlay. Fails if any venue or
 * reference id already exists in the target workspace.
 */
export async function importVenueBundle(
  db: Database,
  storage: FileStorage,
  workspaceId: string,
  bundle: VenueBundle & { files: VenueBundleFiles },
) {
  const parsed = bundleSchema.parse({
    schemaVersion: bundle.schemaVersion,
    exportedAt: bundle.exportedAt,
    sourceWorkspaceId: bundle.sourceWorkspaceId,
    venues: bundle.venues,
    references: bundle.references,
  });
  const venueIds = parsed.venues.map(item => item.id);
  const versionIds = parsed.venues.flatMap(item => item.versions.map(version => version.id));
  const referenceIds = parsed.references.map(item => item.id);
  if (venueIds.length) {
    const existing = await db.select({ id: venue.id }).from(venue)
      .where(and(eq(venue.workspaceId, workspaceId), inArray(venue.id, venueIds)));
    if (existing.length) throw new Error(`Target already has venue ids: ${existing.map(row => row.id).join(', ')}`);
  }
  if (versionIds.length) {
    const existing = await db.select({ id: venueVersion.id }).from(venueVersion)
      .where(and(eq(venueVersion.workspaceId, workspaceId), inArray(venueVersion.id, versionIds)));
    if (existing.length) throw new Error(`Target already has venue version ids: ${existing.map(row => row.id).join(', ')}`);
  }
  if (referenceIds.length) {
    const existing = await db.select({ id: venueReference.id }).from(venueReference)
      .where(and(eq(venueReference.workspaceId, workspaceId), inArray(venueReference.id, referenceIds)));
    if (existing.length) throw new Error(`Target already has venue reference ids: ${existing.map(row => row.id).join(', ')}`);
  }

  await db.transaction(async tx => {
    for (const reference of parsed.references) {
      const bytes = bundle.files.get(reference.file);
      if (!bytes) throw new Error(`Missing underlay file ${reference.file}`);
      const storageKey = storageKeyFor(workspaceId, reference.id);
      await storage.put(storageKey, bytes);
      await tx.insert(venueReference).values({
        id: reference.id,
        workspaceId,
        kind: reference.kind,
        mediaType: reference.mediaType,
        originalName: reference.originalName,
        storageKey,
        pageCount: reference.pageCount ?? null,
        pixelWidth: reference.pixelWidth ?? null,
        pixelHeight: reference.pixelHeight ?? null,
        createdAt: new Date(reference.createdAt),
      });
    }
    for (const item of parsed.venues) {
      await tx.insert(venue).values({ id: item.id, workspaceId, name: item.name });
      for (const version of item.versions) {
        await tx.insert(venueVersion).values({
          id: version.id,
          workspaceId,
          venueId: item.id,
          geometry: parseGeometry(version.geometry),
          createdAt: new Date(version.createdAt),
        });
      }
    }
  });

  return {
    venues: parsed.venues.length,
    versions: versionIds.length,
    references: parsed.references.length,
  };
}

/**
 * Drop productions, Bühnenbilder, Bestand and exports for an in-place upgrade that
 * only keeps Spielstätten and underlays. Auth, workspace branding and venues stay.
 */
export async function pruneNonVenueWorkspaceData(db: Database, workspaceId: string) {
  const [[scenes], [productions], [adaptations], [templates], [drafts], [planRevisions], [packages], [exportPreparations]] = await Promise.all([
    db.select({ value: count() }).from(scene).where(eq(scene.workspaceId, workspaceId)),
    db.select({ value: count() }).from(production).where(eq(production.workspaceId, workspaceId)),
    db.select({ value: count() }).from(adaptation).where(eq(adaptation.workspaceId, workspaceId)),
    db.select({ value: count() }).from(sceneTemplate).where(eq(sceneTemplate.workspaceId, workspaceId)),
    db.select({ value: count() }).from(documentDraft).where(eq(documentDraft.workspaceId, workspaceId)),
    db.select({ value: count() }).from(constructionPlanRevision).where(eq(constructionPlanRevision.workspaceId, workspaceId)),
    db.select({ value: count() }).from(constructionPackage).where(eq(constructionPackage.workspaceId, workspaceId)),
    db.select({ value: count() }).from(exportPreparation).where(eq(exportPreparation.workspaceId, workspaceId)),
  ]);

  await db.transaction(async tx => {
    await tx.delete(managementLink).where(eq(managementLink.workspaceId, workspaceId));
    await tx.delete(managementRecord).where(eq(managementRecord.workspaceId, workspaceId));
    await tx.delete(scheduleFeedToken).where(eq(scheduleFeedToken.workspaceId, workspaceId));
    await tx.delete(workspaceSchedule).where(eq(workspaceSchedule.workspaceId, workspaceId));
    await tx.delete(editingLease).where(eq(editingLease.workspaceId, workspaceId));
    await tx.delete(exportPreparation).where(eq(exportPreparation.workspaceId, workspaceId));
    await tx.delete(constructionPlanRevision).where(eq(constructionPlanRevision.workspaceId, workspaceId));
    await tx.delete(constructionPackage).where(eq(constructionPackage.workspaceId, workspaceId));
    await tx.delete(documentDraft).where(eq(documentDraft.workspaceId, workspaceId));
    await tx.delete(scene).where(eq(scene.workspaceId, workspaceId));
    await tx.delete(sceneTemplate).where(eq(sceneTemplate.workspaceId, workspaceId));
    await tx.delete(adaptation).where(eq(adaptation.workspaceId, workspaceId));
    await tx.delete(production).where(eq(production.workspaceId, workspaceId));
    await tx.delete(inventoryPanel).where(eq(inventoryPanel.workspaceId, workspaceId));
    await tx.delete(inventoryWallType).where(eq(inventoryWallType.workspaceId, workspaceId));
    await tx.delete(inventoryBallast).where(eq(inventoryBallast.workspaceId, workspaceId));
    await tx.delete(inventoryAsset).where(eq(inventoryAsset.workspaceId, workspaceId));
    await tx.delete(assetFile).where(eq(assetFile.workspaceId, workspaceId));
    await tx.delete(surfaceDefinition).where(eq(surfaceDefinition.workspaceId, workspaceId));
    await tx.delete(surfaceTextureFile).where(eq(surfaceTextureFile.workspaceId, workspaceId));
    await tx.delete(stockItem).where(eq(stockItem.workspaceId, workspaceId));
    await tx.delete(stockCount).where(eq(stockCount.workspaceId, workspaceId));
    await tx.delete(partRevision).where(eq(partRevision.workspaceId, workspaceId));
    await tx.delete(partDefinition).where(eq(partDefinition.workspaceId, workspaceId));
    await tx.delete(material).where(eq(material.workspaceId, workspaceId));
    await tx.delete(auditEvent).where(eq(auditEvent.workspaceId, workspaceId));
  });

  return {
    scenes: Number(scenes?.value ?? 0),
    productions: Number(productions?.value ?? 0),
    adaptations: Number(adaptations?.value ?? 0),
    templates: Number(templates?.value ?? 0),
    drafts: Number(drafts?.value ?? 0),
    planRevisions: Number(planRevisions?.value ?? 0),
    packages: Number(packages?.value ?? 0),
    exportPreparations: Number(exportPreparations?.value ?? 0),
  };
}
