import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { eq } from 'drizzle-orm';
import { createApp } from '../../src/server/app.js';
import { account, financeAuditEvent, membership, production, user } from '../../src/server/db/schema.js';
import { bootstrapAdministrator } from '../../src/server/identity/bootstrap.js';
import { testAdministrator, testDatabase } from '../helpers/database.js';

let fixture: Awaited<ReturnType<typeof testDatabase>>;
let app: Awaited<ReturnType<typeof createApp>>;
let base: string;
let adminHeaders: { cookie: string; origin: string };
let memberHeaders: { cookie: string; origin: string };
let auditorHeaders: { cookie: string; origin: string };
let adminUserId: string;
let memberUserId: string;
let auditorUserId: string;
let productionId: string;

const receiptKey = randomBytes(32).toString('hex');
const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

async function loginAs(email: string, password: string) {
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    payload: { email, password },
  });
  assert.equal(login.statusCode, 200, login.body);
  return {
    cookie: login.cookies.map(c => `${c.name}=${c.value}`).join('; '),
    origin: fixture.config.APP_ORIGIN,
  };
}

async function createWorkspaceUser(email: string, name: string, role: 'administrator' | 'editor' | 'viewer') {
  const id = randomUUID();
  const password = 'Test-Password-12345!';
  const passwordHash = await hashPassword(password);
  await fixture.db.insert(user).values({ id, email, name, emailVerified: true });
  await fixture.db.insert(account).values({
    id: randomUUID(),
    accountId: id,
    providerId: 'credential',
    userId: id,
    password: passwordHash,
  });
  await fixture.db.insert(membership).values({ workspaceId: fixture.config.WORKSPACE_ID, userId: id, role });
  return { id, email, password };
}

async function mcpCall(token: string, name: string, args: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
  });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json() as { result?: { isError?: boolean; content?: Array<{ text: string }> }; error?: unknown };
  assert.ok(body.result, `Unexpected MCP response: ${res.body}`);
  const text = body.result.content?.[0]?.text ?? '';
  return {
    isError: Boolean(body.result.isError),
    text,
    data: body.result.isError ? null : JSON.parse(text),
  };
}

before(async () => {
  fixture = await testDatabase('http://localhost:5173', { FINANCE_RECEIPT_KEY: receiptKey });
  const config = fixture.config;
  await bootstrapAdministrator(fixture.db, config, testAdministrator);
  app = await createApp(fixture.db, config);
  base = `/api/workspaces/${config.WORKSPACE_ID}/finance`;
  adminHeaders = await loginAs(testAdministrator.email, testAdministrator.password);

  const [adminRow] = await fixture.db.select({ id: user.id }).from(user).where(eq(user.email, testAdministrator.email));
  adminUserId = adminRow!.id;

  const member = await createWorkspaceUser('member@example.test', 'Test Member', 'editor');
  memberUserId = member.id;
  memberHeaders = await loginAs(member.email, member.password);

  const auditor = await createWorkspaceUser('auditor@example.test', 'Test Auditor', 'viewer');
  auditorUserId = auditor.id;
  auditorHeaders = await loginAs(auditor.email, auditor.password);

  productionId = randomUUID();
  await fixture.db.insert(production).values({
    id: productionId,
    workspaceId: config.WORKSPACE_ID,
    name: 'Test Show',
  });
});

after(async () => {
  await app?.close();
  await fixture?.dispose();
});

test('full group finance lifecycle: roles, dues, recurring costs, receipts, 4-eyes, Storno, audit chain, and scoped MCP', async () => {
  // 1. Member without finance role is denied
  const deniedMember = await app.inject({ method: 'GET', url: `${base}/overview`, headers: memberHeaders });
  assert.equal(deniedMember.statusCode, 403);

  // 2. Workspace admin assigns finance roles (treasurer, member, auditor)
  for (const [uid, role] of [
    [adminUserId, 'treasurer'],
    [memberUserId, 'member'],
    [auditorUserId, 'auditor'],
  ] as const) {
    const res = await app.inject({
      method: 'PUT',
      url: `${base}/roles/${uid}`,
      headers: adminHeaders,
      payload: { financeRole: role },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.headers['cache-control'], 'no-store');
  }

  // 3. Configure dues (including 0 EUR exempt) and recurring cost (continuous)
  const dues1 = await app.inject({
    method: 'PUT',
    url: `${base}/dues`,
    headers: adminHeaders,
    payload: { name: 'Member A', monthlyCents: 2000, effectiveFrom: '2026-01' },
  });
  assert.equal(dues1.statusCode, 200, dues1.body);

  const duesExempt = await app.inject({
    method: 'PUT',
    url: `${base}/dues`,
    headers: adminHeaders,
    payload: { name: 'Member Exempt', monthlyCents: 0, effectiveFrom: '2026-01', notes: 'Exempt' },
  });
  assert.equal(duesExempt.statusCode, 200, duesExempt.body);

  const recurring = await app.inject({
    method: 'PUT',
    url: `${base}/recurring`,
    headers: adminHeaders,
    payload: {
      title: 'Storage Room',
      payee: 'Landlord Org',
      payerName: 'Treasurer',
      amountCents: 8000,
      interval: 'monthly',
      category: 'storage',
      effectiveFrom: '2026-01',
    },
  });
  assert.equal(recurring.statusCode, 200, recurring.body);

  // 4. Receipt upload rejects invalid file type, accepts PDF, encrypts at rest, and audits download
  const badReceipt = await app.inject({
    method: 'POST',
    url: `${base}/receipts`,
    headers: { ...memberHeaders, 'content-type': 'application/pdf', 'x-receipt-filename': 'fake.pdf' },
    payload: Buffer.from('not a pdf'),
  });
  assert.equal(badReceipt.statusCode, 400);

  const goodReceipt = await app.inject({
    method: 'POST',
    url: `${base}/receipts`,
    headers: { ...memberHeaders, 'content-type': 'application/pdf', 'x-receipt-filename': 'kassenzettel.pdf' },
    payload: samplePdf,
  });
  assert.equal(goodReceipt.statusCode, 201, goodReceipt.body);
  const receipt = goodReceipt.json() as { id: string; encrypted: boolean; sha256: string };
  assert.equal(receipt.encrypted, true);

  // Auditor downloads receipt (audited)
  const dl = await app.inject({
    method: 'GET',
    url: `${base}/receipts/${receipt.id}`,
    headers: auditorHeaders,
  });
  assert.equal(dl.statusCode, 200);
  assert.equal(dl.headers['cache-control'], 'no-store');
  assert.equal(dl.headers['x-receipt-sha256'], receipt.sha256);
  assert.deepEqual(dl.rawPayload, samplePdf);

  // 5. Member submits reimbursement with receipt -> pending_approval
  const memberClaim = await app.inject({
    method: 'POST',
    url: `${base}/entries`,
    headers: memberHeaders,
    payload: {
      entryDate: '2026-12-20',
      kind: 'reimbursement',
      amountCents: 2450,
      description: 'Screws for stage',
      receiptId: receipt.id,
    },
  });
  assert.equal(memberClaim.statusCode, 201, memberClaim.body);
  const claim = memberClaim.json() as { id: string; status: string };
  assert.equal(claim.status, 'pending_approval');

  // Treasurer approves member's claim
  const approved = await app.inject({
    method: 'POST',
    url: `${base}/entries/${claim.id}/approve`,
    headers: adminHeaders,
  });
  assert.equal(approved.statusCode, 200, approved.body);
  assert.equal(approved.json().status, 'posted');

  // 6. Treasurer submits large reimbursement (> 50 EUR threshold) -> pending_approval, self-approval blocked!
  const largeClaim = await app.inject({
    method: 'POST',
    url: `${base}/entries`,
    headers: adminHeaders,
    payload: {
      entryDate: '2026-12-21',
      kind: 'reimbursement',
      amountCents: 8500,
      description: 'Plywood order',
    },
  });
  assert.equal(largeClaim.statusCode, 201, largeClaim.body);
  const large = largeClaim.json() as { id: string; status: string };
  assert.equal(large.status, 'pending_approval');

  const selfApprove = await app.inject({
    method: 'POST',
    url: `${base}/entries/${large.id}/approve`,
    headers: adminHeaders,
  });
  assert.equal(selfApprove.statusCode, 403);

  // Auditor (2nd person) approves the large reimbursement
  const auditorApprove = await app.inject({
    method: 'POST',
    url: `${base}/entries/${large.id}/approve`,
    headers: auditorHeaders,
  });
  assert.equal(auditorApprove.statusCode, 200, auditorApprove.body);
  assert.equal(auditorApprove.json().status, 'posted');

  // 7. Reversal (Storno) works once and rejects duplicate reversal
  const storno = await app.inject({
    method: 'POST',
    url: `${base}/entries/${large.id}/reverse`,
    headers: adminHeaders,
    payload: { reason: 'Wrong amount entered' },
  });
  assert.equal(storno.statusCode, 201, storno.body);
  assert.equal(storno.json().kind, 'reversal');
  assert.equal(storno.json().direction, 'in');

  const duplicateStorno = await app.inject({
    method: 'POST',
    url: `${base}/entries/${large.id}/reverse`,
    headers: adminHeaders,
    payload: { reason: 'Duplicate' },
  });
  assert.equal(duplicateStorno.statusCode, 409);

  // 8. MCP token scoping: default PAT (financeScope = none) is denied; PAT with financeScope = write succeeds
  const defaultPatRes = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${fixture.config.WORKSPACE_ID}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Normal Stage PAT', scope: 'write' },
  });
  assert.equal(defaultPatRes.statusCode, 201, defaultPatRes.body);
  const defaultPat = defaultPatRes.json() as { token: string; financeScope: string };
  assert.equal(defaultPat.financeScope, 'none');

  const deniedMcp = await mcpCall(defaultPat.token, 'get_finance_overview');
  assert.equal(deniedMcp.isError, true);

  const financePatRes = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${fixture.config.WORKSPACE_ID}/api-tokens`,
    headers: adminHeaders,
    payload: { label: 'Finance PAT', scope: 'write', financeScope: 'write' },
  });
  assert.equal(financePatRes.statusCode, 201, financePatRes.body);
  const financePat = financePatRes.json() as { token: string; financeScope: string };
  assert.equal(financePat.financeScope, 'write');

  // Upload receipt via MCP and record production expense
  const mcpReceipt = await mcpCall(financePat.token, 'upload_finance_receipt', {
    filename: 'mcp-kassenzettel.pdf',
    contentBase64: samplePdf.toString('base64'),
    notes: 'Uploaded via MCP',
  });
  assert.equal(mcpReceipt.isError, false, mcpReceipt.text);

  const mcpEntry = await mcpCall(financePat.token, 'record_finance_entry', {
    entryDate: '2026-12-21',
    kind: 'production_expense',
    amountCents: 3200,
    description: 'Props via MCP',
    productionId,
    receiptId: mcpReceipt.data.id,
  });
  assert.equal(mcpEntry.isError, false, mcpEntry.text);
  assert.equal(mcpEntry.data.status, 'posted');

  // 9. Audit trail via MCP is verified and records both session and mcp_pat channels
  const mcpAudit = await mcpCall(financePat.token, 'list_finance_audit', { limit: 100 });
  assert.equal(mcpAudit.isError, false, mcpAudit.text);
  assert.equal(mcpAudit.data.chain.valid, true);
  assert.ok(mcpAudit.data.events.some((e: { authChannel: string }) => e.authChannel === 'mcp_pat'));
  assert.ok(mcpAudit.data.events.some((e: { action: string }) => e.action === 'receipt.downloaded'));

  // Verify chain integrity check catches tampering if a row is altered in DB
  const latestSeq = mcpAudit.data.events[0].seq as number;
  await fixture.db.update(financeAuditEvent)
    .set({ summary: 'TAMPERED' })
    .where(eq(financeAuditEvent.seq, latestSeq));

  const tamperedAudit = await app.inject({
    method: 'GET',
    url: `${base}/audit`,
    headers: auditorHeaders,
  });
  assert.equal(tamperedAudit.statusCode, 200);
  assert.equal(tamperedAudit.json().chain.valid, false);
  assert.equal(tamperedAudit.json().chain.brokenAtSeq, latestSeq);
});
