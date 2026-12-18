import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDateRangeAvailability, eventDateRange } from '../src/server/mcp/availability.js';
import {
  API_TOKEN_PREFIX,
  canMcpWrite,
  generateApiToken,
  hashApiToken,
  parseBearerToken,
} from '../src/server/mcp/tokens.js';
import type { HolidayCalendar, ScheduleEvent, ScheduleMember } from '../src/shared/schedule.js';

test('generateApiToken creates sh_pat_ prefixed tokens with deterministic SHA-256 hash', () => {
  const first = generateApiToken();
  const second = generateApiToken();
  assert.ok(first.raw.startsWith(API_TOKEN_PREFIX));
  assert.ok(first.prefix.startsWith(API_TOKEN_PREFIX));
  assert.ok(first.prefix.length < first.raw.length);
  assert.equal(first.hash, hashApiToken(first.raw));
  assert.equal(first.hash.length, 64);
  assert.notEqual(first.raw, second.raw);
  assert.notEqual(first.hash, second.hash);
});

test('parseBearerToken extracts valid Bearer tokens and rejects malformed headers', () => {
  const token = generateApiToken().raw;
  assert.equal(parseBearerToken(`Bearer ${token}`), token);
  assert.equal(parseBearerToken(`bearer   ${token}  `), token);
  assert.equal(parseBearerToken(undefined), null);
  assert.equal(parseBearerToken(''), null);
  assert.equal(parseBearerToken('Basic abcdefghijklmnopqrstuvwxyz'), null);
  assert.equal(parseBearerToken('Bearer short'), null);
});

test('canMcpWrite intersects token scope with live workspace role', () => {
  assert.equal(canMcpWrite({ scope: 'write', workspace: { role: 'administrator' } }, 'management'), true);
  assert.equal(canMcpWrite({ scope: 'write', workspace: { role: 'editor' } }, 'management'), true);
  assert.equal(canMcpWrite({ scope: 'write', workspace: { role: 'viewer' } }, 'management'), false);
  assert.equal(canMcpWrite({ scope: 'read', workspace: { role: 'administrator' } }, 'management'), false);
  assert.equal(canMcpWrite({ scope: 'read', workspace: { role: 'editor' } }, 'management'), false);
});

test('eventDateRange handles exclusive all-day ends and midnight-ending timed events', () => {
  assert.deepEqual(
    eventDateRange({ allDay: true, start: '2026-10-14', end: '2026-10-16' }),
    ['2026-10-14', '2026-10-16'],
  );
  assert.deepEqual(
    eventDateRange({ allDay: false, start: '2026-10-14T22:00:00', end: '2026-10-15T00:00:00' }),
    ['2026-10-14', '2026-10-15'],
  );
  assert.deepEqual(
    eventDateRange({ allDay: false, start: '2026-10-14T22:00:00', end: '2026-10-15T01:00:00' }),
    ['2026-10-14', '2026-10-16'],
  );
});

test('checkDateRangeAvailability reports nicht_da, conflicting events, holidays, and available members', () => {
  const members: ScheduleMember[] = [
    { id: 'm-anna', name: 'Anna', color: '#2563eb', role: 'Technik' },
    { id: 'm-ben', name: 'Ben', color: '#16a34a', role: 'Regie' },
  ];
  const events: ScheduleEvent[] = [
    {
      id: 'ev-unavail',
      eventType: 'nicht_da',
      title: 'Urlaub',
      allDay: true,
      start: '2026-10-14',
      end: '2026-10-16',
      personId: 'm-anna',
    },
    {
      id: 'ev-show',
      eventType: 'auffuehrung',
      title: 'Premiere',
      allDay: false,
      start: '2026-10-15T19:30:00',
      end: '2026-10-15T22:00:00',
      location: 'Altonaer Theater',
    },
  ];
  const holidays: HolidayCalendar[] = [{
    name: 'Hamburg',
    holidays: [{ id: 'h-1', name: 'Herbstferien', kind: 'school', start: '2026-10-12', end: '2026-10-24' }],
  }];

  const day14 = checkDateRangeAvailability('2026-10-14', '2026-10-14', members, events, holidays);
  assert.equal(day14.hasConflicts, true);
  assert.equal(day14.unavailableMembers.length, 1);
  assert.equal(day14.unavailableMembers[0]!.name, 'Anna');
  assert.deepEqual(day14.availableMembers.map(m => m.id), ['m-ben']);
  assert.equal(day14.conflictingEvents.length, 0);
  assert.equal(day14.holidays.length, 1);

  const day15 = checkDateRangeAvailability('2026-10-15', '2026-10-15', members, events, holidays);
  assert.equal(day15.hasConflicts, true);
  assert.equal(day15.unavailableMembers.length, 1);
  assert.equal(day15.conflictingEvents.length, 1);
  assert.equal(day15.conflictingEvents[0]!.title, 'Premiere');

  // 2026-10-16 is the exclusive end of Anna's nicht_da span -> conflict-free
  const day16 = checkDateRangeAvailability('2026-10-16', '2026-10-16', members, events, holidays);
  assert.equal(day16.hasConflicts, false);
  assert.equal(day16.unavailableMembers.length, 0);
  assert.equal(day16.conflictingEvents.length, 0);
  assert.deepEqual(day16.availableMembers.map(m => m.id), ['m-anna', 'm-ben']);

  assert.throws(() => checkDateRangeAvailability('2026-10-18', '2026-10-16', members, events, holidays));
});

test('referencedMaterialKeys and validateDefinition track materials on editable geometry bodies', async () => {
  const { referencedMaterialKeys, planMaterialDelete } = await import('../src/shared/parts/catalogPlans.js');
  const { createPartContext } = await import('../src/shared/parts/definition.js');
  const { addGeometryRect, geometryHandles, pushPullGeometryFace, setGeometryBodyMaterial } = await import('../src/shared/parts/modelGeometry/designerBridge.js');
  const { STARTER_MATERIALS } = await import('../src/shared/parts/starter/materials.js');
  const { validateDefinition } = await import('../src/shared/parts/validate.js');

  const base = {
    id: '00000000-0000-4000-8000-000000000099',
    revision: 1,
    name: 'Stehtisch Test',
    category: 'Möbel',
    parameters: [],
    bodies: [],
    traits: { stock: 'none' as const },
  };
  const rect = addGeometryRect(base, {
    corner: { x: 0, y: 0, z: 0 },
    opposite: { x: 500, y: 0, z: 500 },
    u: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
  });
  assert.equal(rect.ok, true);
  const handle = geometryHandles(rect.definition)[0];
  assert.ok(handle);
  const extruded = pushPullGeometryFace(rect.definition, handle, 36);
  assert.equal(extruded.ok, true);
  const assigned = setGeometryBodyMaterial(extruded.definition, extruded.definition.geometry!.bodies[0]!.id, 'betonoptik');
  assert.equal(assigned.ok, true);
  const part = assigned.definition;

  assert.deepEqual([...referencedMaterialKeys(part)], ['betonoptik']);

  const concrete = {
    kind: 'hardware' as const,
    key: 'betonoptik',
    name: 'Betonoptik',
    color: '#ababab',
    finish: { kind: 'library' as const, ref: 'library:concrete-plate', scaleMm: 400 },
    weightKgPerPiece: 0,
  };
  const del = planMaterialDelete('betonoptik', concrete, [part]);
  assert.equal(del.ok, false);

  const missingCtx = createPartContext({ materials: STARTER_MATERIALS });
  const invalid = validateDefinition(part, missingCtx);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.issues.some(item => item.code === 'unknown-material' && item.material === 'betonoptik'));

  const validCtx = createPartContext({ materials: [...STARTER_MATERIALS, concrete] });
  const valid = validateDefinition(part, validCtx);
  assert.equal(valid.ok, true);
});

test('MCP server registers material management and surface finish discovery tools', async () => {
  const { createStageHarbourMcpServer } = await import('../src/server/mcp/server.js');
  const server = createStageHarbourMcpServer({
    db: {} as never,
    principal: {
      scope: 'write',
      user: { id: 'u-1', name: 'Test', email: 'test@example.com' },
      workspace: { id: '00000000-0000-4000-8000-000000000001', name: 'HTS', role: 'administrator' },
    },
    clock: () => new Date('2026-12-18T10:00:00Z'),
  } as never, 'test');
  const registered = (server as unknown as { _registeredTools: Record<string, unknown> })._registeredTools;
  assert.ok(registered.list_materials, 'list_materials registered');
  assert.ok(registered.list_surface_finishes, 'list_surface_finishes registered');
  assert.ok(registered.upsert_material, 'upsert_material registered');
  assert.ok(registered.delete_material, 'delete_material registered');
});
