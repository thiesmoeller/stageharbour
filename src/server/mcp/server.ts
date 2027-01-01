import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpToolContext } from './context.js';
import { registerFinanceTools } from './tools/finance.js';
import { registerGastspielTools } from './tools/gastspiel.js';
import { registerInventoryTools } from './tools/inventory.js';
import { registerManagementTools } from './tools/management.js';
import { registerPartTools } from './tools/parts.js';
import { registerScheduleTools } from './tools/schedule.js';
import { registerVenueTools } from './tools/venues.js';
import { registerWorkspaceTools } from './tools/workspace.js';

export const STAGEHARBOUR_MCP_INSTRUCTIONS = `You are connected to StageHarbour, a theatre production, venue, and team schedule backend.

## Domain Model
- **Production** — a theatre play/show. Has stage scenes/adaptations, venue bookings, performances, sessions, and tasks.
- **Venue** — a theatre hall or guest location (with stage dimensions and contacts).
- **Booking** — a production's engagement at a venue (status: enquiry | option | confirmed | declined | cancelled), holding option deadlines, load-in/load-out, parking, technical, and access notes.
- **Performance** — a specific show date/time under a Booking. Performances under \`confirmed\` bookings automatically project into the team schedule as \`auffuehrung\`; \`option\` bookings project as \`auffuehrung_plan\`.
- **Session** — a rehearsal, load-in (\`loadIn\`), strike, travel, or meeting under a production/booking that also projects into the team schedule.
- **Conversation** — a logged email, call, or meeting exchange tied to a Booking (requires coordination permission). Create with \`log_conversation\`; correct an existing record with \`update_conversation\`.
- **Contact** — a venue contact person (requires coordination permission).
- **Team Schedule** — workspace-wide calendar combining manual events (\`nicht_da\`, \`probentermin\`, \`aufbautermin\`, \`auffuehrung_plan\`, \`auffuehrung\`) with projected performances and sessions.

## Timestamps
- All-day events (\`allDay: true\`): \`YYYY-MM-DD\` dates where \`end\` is **exclusive** (e.g. a single day on 2026-10-14 uses \`start: "2026-10-14", end: "2026-10-15"\`).
- Timed events (\`allDay: false\`): Europe/Berlin wall-clock timestamps formatted \`YYYY-MM-DDTHH:MM:00\` (no \`Z\` or offset).

## Canonical Venue-Email Workflow
1. **Discover context first**: Always call \`get_workspace_overview\` before guessing any IDs for productions, venues, bookings, or team members.
2. **Check conflicts**: Before confirming or proposing dates from a venue email, call \`check_availability\` with the candidate date(s) to spot team \`nicht_da\` blocks, existing shows, and holidays.
3. **Create or update the booking**: Use \`upsert_booking\` (link \`venueId\` when the venue exists) to record status (\`enquiry\` / \`option\` / \`confirmed\`), \`optionUntil\`, load-in/out, parking, and tech details.
4. **Add show dates & load-in**: Use \`add_performance\` for show dates (they automatically appear in the team schedule and sync to external calendars) and \`add_session\` for rehearsals/load-in/strike. Use \`add_schedule_event\` only for standalone team calendar entries not tied to a booking.
5. **Log the email & follow-ups**: When you have coordination access, use \`upsert_contact\` for new venue contacts and \`log_conversation\` (\`channel: "email"\`) to attach a concise summary and decision to the booking. Use \`update_conversation\` to correct an existing log. Create any open questions as \`create_task\` with \`purpose: "venueQuestion"\`.

## Authoring New Parts (Bauteile) & Materials Workflow
1. Call \`list_materials\` and \`get_part_schema\` (and optionally \`list_parts\` + \`get_part\` on a starter part for idiomatic structure).
2. If a part needs a material or surface finish not yet in the workspace, call \`list_surface_finishes\` to discover valid built-in \`library:<id>\` finishes, RAL paint swatches, and custom registry surfaces, then call \`upsert_material\` to create or update the workspace material.
3. Draft a parametric \`PartDefinition\` in millimetres (\`+X\` right, \`+Y\` up from floor \`y=0\`, \`+Z\` toward audience) using real workspace material keys (or assign \`material\` keys to \`geometry.bodies\` on editable-geometry parts).
4. Call \`validate_part\` to check formulas, parameter ranges, bounds, weight, and cut list — fix any reported \`issues\` before saving.
5. Call \`create_part\` (or \`save_part_revision\` to iterate on an existing part). Saved parts are immediately available in the workspace Part Library for placement in any production scene.

## Authoring & Updating Venue Designs Workflow
1. Call \`get_venue_schema\` to inspect the \`VenueGeometry\` JSON Schema and coordinate conventions (mm, \`+X\` right, \`+Y\` away from audience / upstage, \`elevation\` up from audience floor).
2. For an existing venue, call \`get_venue_geometry\` to load its latest \`VenueGeometry\` and \`venueVersionId\`.
3. Call \`validate_venue_geometry\` to verify outline, platforms, walls/pillars, overhead boxes, and audience placeholders before saving.
4. Call \`create_venue\` for a new venue or \`save_venue_version\` (passing \`expectedVersionId\` to prevent clobbering concurrent edits) to publish a new immutable venue version.
`;

export function createStageHarbourMcpServer(ctx: McpToolContext, version: string): McpServer {
  const server = new McpServer(
    { name: 'stageharbour', version },
    { instructions: STAGEHARBOUR_MCP_INSTRUCTIONS },
  );

  registerWorkspaceTools(server, ctx);
  registerScheduleTools(server, ctx);
  registerManagementTools(server, ctx);
  registerInventoryTools(server, ctx);
  registerPartTools(server, ctx);
  registerFinanceTools(server, ctx);
  registerGastspielTools(server, ctx);
  registerVenueTools(server, ctx);

  return server;
}
