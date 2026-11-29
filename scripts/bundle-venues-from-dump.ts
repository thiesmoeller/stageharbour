/**
 * Build a venue migration bundle from a CapRover-style pg_dump (.sql.gz) plus
 * the extracted app storage volume — no running Postgres required.
 *
 *   node --import tsx scripts/bundle-venues-from-dump.ts \
 *     --dump /path/to/stageplanner-db.sql.gz \
 *     --storage /path/to/stageharbour-data/_data \
 *     --out ./venue-bundle
 */
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { venueGeometrySchema } from '../src/shared/layout.js';
import { writeVenueBundle, type VenueBundle } from '../src/server/venues/venueBundle.js';

function arg(name: string, argv: string[]) {
  const index = argv.indexOf(name);
  if (index < 0 || !argv[index + 1]) throw new Error(`Missing ${name}`);
  return argv[index + 1]!;
}

function unescapePg(value: string) {
  if (value === '\\N') return null;
  return value
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\\\/g, '\\');
}

async function* copyRows(dumpPath: string, table: string) {
  const stream = dumpPath.endsWith('.gz')
    ? createReadStream(dumpPath).pipe(createGunzip())
    : createReadStream(dumpPath);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let columns: string[] | undefined;
  for await (const line of lines) {
    if (!columns) {
      const match = line.match(new RegExp(`^COPY public\\.${table} \\((.+)\\) FROM stdin;`));
      if (!match) continue;
      columns = match[1]!.split(', ').map(name => name.trim());
      continue;
    }
    if (line === '\\.') break;
    const cells = line.split('\t').map(unescapePg);
    if (cells.length !== columns.length) {
      throw new Error(`${table}: expected ${columns.length} columns, got ${cells.length}`);
    }
    const row: Record<string, string | null> = {};
    for (let i = 0; i < columns.length; i += 1) row[columns[i]!] = cells[i]!;
    yield row;
  }
  if (!columns) throw new Error(`COPY public.${table} not found in dump`);
}

async function main(argv: string[]) {
  const dumpPath = resolve(arg('--dump', argv));
  const storageRoot = resolve(arg('--storage', argv));
  const outDir = resolve(arg('--out', argv));

  const venues: Array<{ id: string; workspaceId: string; name: string }> = [];
  for await (const row of copyRows(dumpPath, 'venue')) {
    venues.push({ id: row.id!, workspaceId: row.workspace_id!, name: row.name! });
  }

  const versions: Array<{ id: string; workspaceId: string; venueId: string; geometry: unknown; createdAt: string }> = [];
  const geometryErrors: string[] = [];
  for await (const row of copyRows(dumpPath, 'venue_version')) {
    let geometry: unknown;
    try {
      geometry = venueGeometrySchema.parse(JSON.parse(row.geometry!));
    } catch (error) {
      geometryErrors.push(`${row.id}: ${error instanceof Error ? error.message : String(error)}`);
      geometry = JSON.parse(row.geometry!);
    }
    versions.push({
      id: row.id!,
      workspaceId: row.workspace_id!,
      venueId: row.venue_id!,
      geometry,
      createdAt: new Date(row.created_at!).toISOString(),
    });
  }

  const references: VenueBundle['references'] = [];
  const files = new Map<string, Buffer>();
  for await (const row of copyRows(dumpPath, 'venue_reference')) {
    const storageKey = row.storage_key!;
    const bytes = await readFile(join(storageRoot, storageKey));
    const relative = `${row.id}${row.media_type === 'application/pdf' ? '.pdf' : '.png'}`;
    files.set(relative, bytes);
    references.push({
      id: row.id!,
      kind: row.kind as 'image' | 'pdf',
      mediaType: row.media_type!,
      originalName: row.original_name!,
      pageCount: row.page_count ? Number(row.page_count) : null,
      pixelWidth: row.pixel_width ? Number(row.pixel_width) : null,
      pixelHeight: row.pixel_height ? Number(row.pixel_height) : null,
      createdAt: new Date(row.created_at!).toISOString(),
      file: relative,
    });
  }

  const workspaceIds = [...new Set(venues.map(item => item.workspaceId))];
  if (workspaceIds.length !== 1) throw new Error(`Expected one workspace, found ${workspaceIds.join(', ') || 'none'}`);

  const byVenue = new Map(venues.map(item => [item.id, [] as typeof versions]));
  for (const version of versions) {
    const list = byVenue.get(version.venueId);
    if (!list) throw new Error(`Orphan venue_version ${version.id} for venue ${version.venueId}`);
    list.push(version);
  }

  const bundle = {
    schemaVersion: 1 as const,
    exportedAt: new Date().toISOString(),
    sourceWorkspaceId: workspaceIds[0]!,
    venues: venues.map(item => {
      const list = byVenue.get(item.id) ?? [];
      if (!list.length) throw new Error(`Venue ${item.name} has no versions`);
      return {
        id: item.id,
        name: item.name,
        versions: list
          .slice()
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .map(version => ({ id: version.id, createdAt: version.createdAt, geometry: version.geometry })),
      };
    }),
    references,
    files,
  };

  await writeVenueBundle(outDir, bundle);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'SUMMARY.txt'), [
    `source dump: ${dumpPath}`,
    `storage: ${storageRoot}`,
    `workspace: ${bundle.sourceWorkspaceId}`,
    `venues: ${bundle.venues.length}`,
    ...bundle.venues.map(item => `  - ${item.name} (${item.versions.length} versions)`),
    `underlays: ${bundle.references.length}`,
    ...bundle.references.map(item => `  - ${item.originalName} (${item.id}, ${item.mediaType})`),
    geometryErrors.length
      ? `geometry validation errors: ${geometryErrors.length}\n${geometryErrors.map(line => `  - ${line}`).join('\n')}`
      : 'geometry validation: all venue versions parse with current schema',
    '',
  ].join('\n'));

  console.log(`Wrote ${bundle.venues.length} venues / ${bundle.references.length} underlays → ${outDir}`);
  if (geometryErrors.length) {
    console.error(`${geometryErrors.length} geometry validation error(s); see ${join(outDir, 'SUMMARY.txt')}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
