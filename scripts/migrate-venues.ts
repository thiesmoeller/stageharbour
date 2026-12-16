/**
 * Export / import Spielstätten + underlays, or prune non-venue data on an upgraded install.
 *
 *   # From a restored main dump (or live backup):
 *   SOURCE_DATABASE_URL=… SOURCE_STORAGE_DIR=… npm run db:migrate-venues -- export ./venue-bundle
 *
 *   # Into a fresh/dev workspace (uses .env DATABASE_URL, STORAGE_DIR, WORKSPACE_ID):
 *   npm run db:migrate-venues -- import ./venue-bundle
 *
 *   # In-place after DDL migrate: drop productions/scenes/inventory, keep venues:
 *   npm run db:migrate-venues -- prune --confirm
 *
 * Inside the production Docker container (no tsx / no .env):
 *   node dist/server/cli/migrate-venues.js <export|import|prune> …
 */
import { runMigrateVenues } from '../src/server/cli/migrate-venues.js';

await runMigrateVenues(process.argv.slice(2));
