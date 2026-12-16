import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readConfig } from '../config.js';
import { connectDatabase } from '../db/connection.js';
import { localFilesystem } from '../exports/storage.js';
import {
  exportVenueBundle, importVenueBundle, pruneNonVenueWorkspaceData, readVenueBundle, writeVenueBundle,
} from '../venues/venueBundle.js';

function usage() {
  console.log(`Usage:
  node dist/server/cli/migrate-venues.js export <directory>
  node dist/server/cli/migrate-venues.js import <directory>
  node dist/server/cli/migrate-venues.js prune --confirm

  (local dev: npm run db:migrate-venues -- <export|import|prune> …)

Environment:
  export uses SOURCE_DATABASE_URL + SOURCE_STORAGE_DIR + SOURCE_WORKSPACE_ID
    (falls back to DATABASE_URL / STORAGE_DIR / WORKSPACE_ID)
  import and prune use DATABASE_URL / STORAGE_DIR / WORKSPACE_ID`);
}

async function withDb(url: string, run: (db: ReturnType<typeof connectDatabase>['db']) => Promise<void>) {
  const { db, pool } = connectDatabase(url);
  try { await run(db); }
  finally { await pool.end(); }
}

export async function runMigrateVenues(argv: string[]) {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    usage();
    return;
  }

  if (command === 'export') {
    const directory = rest[0];
    if (!directory) throw new Error('export requires a directory path');
    const config = readConfig();
    const url = process.env.SOURCE_DATABASE_URL ?? config.DATABASE_URL;
    const storageDir = process.env.SOURCE_STORAGE_DIR ?? config.STORAGE_DIR;
    const workspaceId = process.env.SOURCE_WORKSPACE_ID ?? config.WORKSPACE_ID;
    await withDb(url, async db => {
      const bundle = await exportVenueBundle(db, localFilesystem(storageDir), workspaceId);
      await writeVenueBundle(resolve(directory), bundle);
      console.log(`Exported ${bundle.venues.length} venues, ${bundle.references.length} underlays → ${resolve(directory)}`);
    });
    return;
  }

  if (command === 'import') {
    const directory = rest[0];
    if (!directory) throw new Error('import requires a directory path');
    const config = readConfig();
    await withDb(config.DATABASE_URL, async db => {
      const bundle = await readVenueBundle(resolve(directory));
      const result = await importVenueBundle(
        db, localFilesystem(config.STORAGE_DIR), config.WORKSPACE_ID, bundle,
      );
      console.log(`Imported ${result.venues} venues, ${result.versions} versions, ${result.references} underlays.`);
    });
    return;
  }

  if (command === 'prune') {
    if (!rest.includes('--confirm')) {
      throw new Error('prune deletes productions, scenes and inventory. Re-run with --confirm.');
    }
    const config = readConfig();
    await withDb(config.DATABASE_URL, async db => {
      const result = await pruneNonVenueWorkspaceData(db, config.WORKSPACE_ID);
      console.log('Pruned non-venue workspace data:', result);
    });
    return;
  }

  usage();
  throw new Error(`Unknown command: ${command}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runMigrateVenues(process.argv.slice(2));
}
