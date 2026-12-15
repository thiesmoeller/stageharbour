import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { blankTask, newRow, type ManagementRecord, type ManagementView, type Row } from '../../src/shared/management.js';
import { startCatalogApp, type CatalogApp, type Role } from '../helpers/catalogApp.js';

let t: CatalogApp;
let path: string;
before(async () => {
  t = await startCatalogApp();
  path = t.base + '/management';
});
after(async () => { await t?.close(); });

async function createScene() {
  const result = await t.send('editor', 'POST', t.base + '/scenes', {
    productionName: 'Gastspiel', sceneName: 'Probe', venueName: 'Halle', width: 8000, depth: 6000,
  });
  assert.equal(result.status, 201);
  return result.body as { id: string; productionId: string; venueId: string };
}

async function view(role: Role) {
  const response = await t.send<ManagementView>(role, 'GET', path);
  assert.equal(response.status, 200);
  return response.body;
}
const put = (role: Role, rows: ManagementRecord[], remove: {id: string; revision: number}[] = []) =>
  t.send<ManagementView>(role, 'PUT', path, { put: rows, remove });

test('private calls produce shared follow-ups, with separate coordination and participation grants', async () => {
  const { productionId, id, venueId } = await createScene();
  const person: Row<'person'> = { ...newRow(), kind: 'person', name: 'Anna', skills: [] };
  const helper = { ...person, ...newRow(), name: 'Erik' };
  const booking: Row<'booking'> = {
    ...newRow(), kind: 'booking', title: 'Gastspiel', productionId, venueId, venueName: 'Halle', status: 'confirmed',
    technical: 'open', access: '', equipment: '', staffing: '', parking: '', loadIn: '', loadOut: '', settlement: 'pending',
    delivered: false, returned: false, retrospective: '', closed: false,
  };
  const contact: Row<'contact'> = {
    ...newRow(), kind: 'contact', name: 'Privatkontakt', role: 'Technik', details: 'privat@example.org', venueId, venueName: 'Halle',
  };
  const task = { ...blankTask(productionId), title: 'Zugang klären', ownerId: person.id, due: '2027-01-19', bookingId: booking.id };
  const call: Row<'conversation'> = {
    ...newRow(), kind: 'conversation', productionId, bookingId: booking.id, contactId: contact.id, taskId: task.id,
    date: '2027-01-10', channel: 'call', participants: 'Privatkontakt', summary: 'Vertraulich', decision: '', reply: '',
  };
  const session: Row<'session'> = {
    ...newRow(), kind: 'session', productionId, title: 'Bautag', type: 'workshop', allDay: true,
    start: '2027-01-19', end: '2027-01-20', location: 'Halle', resourceIds: [], taskIds: [task.id], skills: [], headcount: 2,
    notes: 'Interne Notiz', invitations: [person, helper].map(p => ({personId: p.id, reply: 'invited'})),
  };
  assert.equal((await t.send('anonymous', 'GET', path)).status, 401);
  assert.equal((await t.app.inject({ method: 'PUT', url: path, headers: {cookie: t.headers.administrator.cookie},
    payload: {put: [booking], remove: []} })).statusCode, 403);
  const created = await put('administrator', [call, contact, task, session, person, helper, booking]);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.accounts.length, 3);
  assert.equal(created.body.canCoordinate, true);
  for (const role of ['viewer', 'editor'] as const) {
    const result = await view(role);
    assert.deepEqual(result.accounts, []);
    assert.deepEqual(result.records.find(row => row.id === task.id), { ...task, revision: 1 });
    assert.doesNotMatch(JSON.stringify(result), /Privatkontakt|privat@example|Vertraulich/);
    assert.equal((await put(role, [], [{ id: call.id, revision: 1 }])).status, 403);
    assert.equal((await put(role, [{ ...contact, revision: 1 }])).status, 403);
  }
  assert.equal((await put('viewer', [{ ...task, revision: 1, notes: 'Nein' }])).status, 403);
  const grant: Row<'grant'> = {
    ...newRow(), kind: 'grant', userId: t.ids.viewer, personId: person.id, participate: true, coordinate: false,
  };
  const coordinator = { ...grant, ...newRow(), userId: t.ids.editor, personId: undefined, participate: false, coordinate: true };
  assert.equal((await put('editor', [coordinator])).status, 403);
  assert.equal((await put('administrator', [grant, coordinator])).status, 200);
  const participant = await view('viewer');
  assert.equal(participant.canManage, false);
  assert.equal(participant.canParticipate, true);
  assert.equal(participant.personId, person.id);
  assert.equal(participant.records.some(row => row.kind === 'grant'), false);
  assert.equal((await view('editor')).records.some(row => row.id === call.id), true);
  assert.equal((await put('editor', [{ ...booking, revision: 1, closed: true }])).status, 409);
  assert.equal((await put('editor', [{ ...call, revision: 1, reply: 'Ja', repliedOn: '2027-01-09' }])).status, 400);
  assert.equal((await put('editor', [{ ...call, revision: 1, reply: 'Ja' }])).status, 200);
  assert.equal((await put('administrator', [{ ...call, revision: 1, reply: 'Nein' }])).status, 409);
  assert.equal((await t.send('viewer', 'POST', t.base + '/scenes/' + id + '/lease', {})).status, 403);
  const reply: Row<'session'> = { ...session, revision: 1, invitations: [{ personId: person.id, reply: 'confirmed' }, session.invitations[1]!] };
  const progress: Row<'task'> = { ...task, revision: 1, state: 'waiting', notes: 'Rückruf', waitingReason: 'Unklar', reviewOn: '2027-01-12' };
  assert.equal((await put('viewer', [{...reply, headcount: 3}])).status, 403);
  assert.equal((await put('viewer', [{...reply, invitations: reply.invitations.map(i => ({...i, reply: 'confirmed'}))}])).status, 403);
  assert.equal((await put('viewer', [reply, {...progress, ownerId: helper.id}])).status, 403);
  assert.equal((await put('viewer', [reply, progress])).status, 200);
  assert.equal((await put('viewer', [reply])).status, 409);
  assert.equal((await put('editor', [{ ...session, revision: 1 }])).status, 409);
  assert.deepEqual((await view('editor')).records.find(row => row.id === reply.id), { ...reply, revision: 2 });
  const feed = await t.send('editor', 'POST', t.base + '/schedule/feeds', { label: 'Team' });
  const ics = await t.app.inject({ url: feed.body.feedPath });
  assert.match(ics.body, /Bautag/);
  assert.doesNotMatch(ics.body, /Privatkontakt|privat@example|Vertraulich|Interne Notiz/);
  assert.equal((await put('administrator', [], [{id: grant.id, revision: 1}, {id: coordinator.id, revision: 1}])).status, 200);
  assert.equal((await put('viewer', [{...progress, revision: 2}])).status, 403);
  assert.equal((await view('editor')).canCoordinate, false);
});

test('same-row writes conflict, different tasks save independently, invalid batches roll back', async () => {
  const { productionId, id } = await createScene();
  await t.send('administrator', 'POST', t.base + '/scenes/' + id + '/lease', {});
  const a = { ...blankTask(productionId), title: 'A', sceneId: id };
  const b = { ...blankTask(productionId), title: 'B', requires: [a.id] };
  assert.equal((await put('editor', [b, a])).status, 200);
  const results = await Promise.all([a,b].map(row => put('editor', [{...row, revision: 1, notes: 'Plan'}])));
  assert.deepEqual(results.map(r => r.status), [200, 200]);
  const race = await Promise.all(['Links','Rechts'].map(notes => put('editor', [{...a, revision: 2, notes}])));
  assert.deepEqual(race.map(r => r.status).sort(), [200,409]);
  assert.equal((await put('editor', [{...b, revision: 2}, {...a, revision: 2}])).status, 409);
  assert.equal((await put('editor', [{...a, revision: 3, requires: [b.id]}])).status, 400);
  assert.equal((await put('editor', [], [{ id: a.id, revision: 3 }])).status, 400);
  assert.equal((await t.send('administrator', 'DELETE', t.base + '/scenes/' + id)).status, 409);
  assert.equal((await put('editor', [{...b, revision: 2, requires: []}], [{ id: a.id, revision: 3 }])).status, 200);
  assert.equal((await view('editor')).records.some(r => r.id === a.id), false);
});

test('workspace, role, calendar and strict input boundaries survive direct requests', async () => {
  const { productionId, venueId } = await createScene();
  const second = '/api/workspaces/' + await t.addWorkspace('Weitere Gruppe') + '/management';
  const task = { ...blankTask(productionId), title: 'Aufgabe' };
  const contact = { ...newRow(), kind: 'contact', name: 'A', venueName: 'Halle', venueId, role: '', details: '' };
  const grant = { ...newRow(), kind: 'grant', userId: t.ids.viewer, participate: false, coordinate: true };
  for (const row of [task, contact, grant]) {
    assert.equal((await t.send('administrator','PUT',second,{put: [row],remove: []})).status,400);
  }
  assert.equal((await t.send('viewer','GET',second)).status,404);
  const editorGrant = { ...grant, userId: t.ids.editor };
  assert.equal((await t.send('administrator','PUT',second,{put: [editorGrant], remove: []})).status,200);
  assert.equal((await t.send('administrator','DELETE',second.replace('/management', '/members/' + t.ids.editor))).status,200);
  assert.deepEqual((await t.send('administrator','GET',second)).body.records,[]);
  assert.equal((await t.send('editor','PUT',path,{put: [{...task, actualCost: 45}], remove: []})).status,400);
  const calendar = { version: 0, events: [], members: [{ id: 'm', name: 'Ada', color: '#ffffff' }] };
  assert.equal((await t.send('editor', 'PUT', t.base + '/schedule', calendar)).status, 200);
  assert.equal((await put('editor', [{ ...newRow(), kind: 'person', name: 'Ada', scheduleMemberId: 'm', skills: [] }])).status, 200);
  assert.equal((await t.send('editor', 'PUT', t.base + '/schedule', {...calendar, members: [], version: 1})).status, 409);
});

test('stock receipt and return are atomic, guarded against concurrent retries and inventory leases', async () => {
  const {productionId} = await createScene();
  const path = t.base + '/stock/counts';
  const count = await t.send('editor','PUT',path,{materialKey: 'concrete-400', quantity: 3});
  const quantity = async () => (await t.send('editor','GET',path)).body[0].quantity;
  const order: Row<'supply'> = {
    ...newRow(), kind: 'supply', title: 'Platten', productionId, taskIds: [], quantity: 2,
    countId: count.body.id, supplier: '', status: 'ordered', returnRequired: true, notes: '',
  };
  assert.equal((await put('editor', [order])).status, 200);
  const received = { ...order, revision: 1, status: 'received' } as const;
  const lease = t.base + '/inventory/lease';
  await t.send('administrator', 'POST', lease, {});
  assert.equal((await put('editor',[received])).status, 423);
  await t.send('administrator', 'POST', lease + '/release', {});
  assert.equal(await quantity(), 3);
  const results = await Promise.all([put('editor',[received]), put('editor',[received])]);
  assert.deepEqual(results.map(r => r.status).sort(), [200,409]);
  assert.equal(await quantity(), 5);
  assert.equal((await put('editor',[{...order, revision: 2}])).status, 409);
  assert.equal((await put('editor',[{...received, revision: 2, status: 'returned'}])).status, 200);
  assert.equal(await quantity(), 3);
});
