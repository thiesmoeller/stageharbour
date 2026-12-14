# Finance journal database foundation

Apply this migration as a PostgreSQL administrator in a dedicated finance database on a fresh PostgreSQL cluster. It creates cluster-wide roles. The stage planner does not load this migration, connect to this database, or expose a finance endpoint. Use synthetic data with this foundation.

Run the integration tests against a disposable PostgreSQL instance.

```sh
psql -X --set=ON_ERROR_STOP=1 --dbname=finance_test --file=finance/001_journal.sql
psql -X --set=ON_ERROR_STOP=1 --dbname=finance_test --file=finance/journal.test.sql
```

The migration is a one-time installation. The tests create synthetic principals and journal records in a transaction and roll them back.

## Roles and workspace access

The schema and tables belong to the `hts_finance_owner` role, which has no login. Administrators manage the private `finance.workspace_actor` table. Use separate database login identities to attribute calls to individual actors. Store the identity's `regrole::oid` and the stable actor UUID for each workspace. The uniqueness constraints prevent the same workspace actor from occupying multiple mappings or a login from representing multiple actors in one workspace.

Grant `hts_finance_reader`, `hts_finance_submitter`, and `hts_finance_approver` according to the identity's responsibilities. Submission and approval also require their respective permission in the workspace mapping. Journal and approval rows use forced row-level security keyed to the authenticated database session identity. Keep administrative credentials and the owner role out of the application. Remove workspace mappings when deprovisioning a login. Preserve actor UUIDs across login changes so historical attribution and separation of duties remain consistent.

## Posting and corrections

- `finance.submit_entry` accepts a workspace UUID, a request UUID, a currency, an ordered array of account and signed-cent pairs, and the beneficiary's UUID. Use the beneficiary's canonical identity from an authoritative source. The stored line amounts are signed integers in cents, with at least two distinct accounts and a zero sum. Each entry has one currency. The database checks currency format. A future caller must limit currencies to those it supports in cents.
- Repeating a submission with the same workspace, request UUID, actor and payload returns the original entry ID. Payload order is part of the idempotency contract. A reused key with a different payload fails. Use PostgreSQL's default READ COMMITTED isolation or retry serialization failures at the transaction boundary.
- `finance.approve_entry` posts a submission by appending an approval. It requires an authorized actor different from both the submitter and beneficiary. A retry by the same approver keeps the original approval. Consumers of posted entries join `finance.entry` to `finance.approval` on both workspace and entry UUID.
- `finance.submit_reversal` proposes a correction of an approved original. It copies the beneficiary, currency and accounts and negates every line amount. A reversal requires its own independent approval. The database permits one reversal per original and keeps both records.

The immutable submission and approval records capture the stable actor UUIDs, database timestamps and reversal links. Application roles have no direct write grants. Statement triggers reject updates, deletes and truncation. Database administrators can modify the schema and remain inside the trust boundary. Independently signed audit checkpoints and external retention are follow-on work for detecting privileged changes.

## Server-side journal adapter

Apply `finance/002_journal_adapter.sql` after the foundation migration in the dedicated finance database. The adapter receives a finance passkey session resolved by the server and acquires an exclusive connection authenticated as that actor's finance database login. It checks and locks the workspace mapping against PostgreSQL's `session_user` for the duration of the write. Approver identities also need the reader role to retrieve the immutable submitter and beneficiary for the independence check.

The adapter accepts positive EUR cents as canonical decimal strings and assigns ledger accounts by posting type. Dues debit cash and credit dues income. Members can record dues for themselves, and treasurers can record them for other mapped workspace members. Reimbursements debit reimbursement expense and credit reimbursement payable, and members submit these for themselves. Approval posts the expense and creates a payable in the journal. Paying that payable requires a separate financial operation outside this adapter. Reversal proposals and approvals require a treasurer with two enrolled authenticators and a passkey verification within the previous five minutes.

Run the SQL suite and adapter integration test together against a disposable cluster with PostgreSQL 15 tools and the repository's Node dependencies installed.

```sh
PG_BIN=/path/to/postgresql-15/bin bash finance/test-journal-adapter.sh
```

With `pg_config` on your path, you can omit `PG_BIN`. The script starts a fresh cluster with a private Unix socket under a temporary directory, uses synthetic actor logins and entries, then stops the cluster and deletes the temporary directory.

## Optional private HTTP journal

Pass a configured FinanceJournal as the third argument to createFinanceService. No journal routes are registered without that adapter. Each POST requires the configured origin and a current private passkey session. Workspace and actor always come from that session.

| Path | Strict JSON inputs | Result |
| --- | --- | --- |
| /api/finance/journal/entries | kind (dues or reimbursement), requestKey (UUID), cents (positive decimal string), optional beneficiaryId (UUID) | entryId pending approval |
| /api/finance/journal/approve | entryId | 204 on approval |
| /api/finance/journal/reverse | entryId and a new requestKey | entryId of a pending reversal |

Reuse the original request key to retry the same operation. The HTTP integration test runs two synthetic WebAuthn logins against separate PostgreSQL principals. The service records ledger entries only. Allocation to membership months and simulated cash reimbursement in the local UI are independent of this database.

## Optional private production planning

Apply `finance/003_production_plans.sql` in the dedicated finance database after the journal migrations. Grant `hts_finance_planner` to each authorized treasurer's finance database login and add the login to `finance.workspace_actor` for the appropriate workspace. The service checks that the current finance passkey session has the treasurer role, then obtains an exclusive connection authenticated as that actor. The database functions lock the matching actor and workspace mapping for the transaction. Forced row-level security restricts plan access to the workspace. The planner role has access to the planning functions and requires separate grants for journal operations.

Pass `{ planning: new FinancePlanningStore({ connect }), staticRoot }` as the fourth argument to `createFinanceService`. The optional `staticRoot` contains the private frontend build with `index.html` and an `assets` directory. Host the service at the dedicated finance origin used by its passkey gate. The sign-in shell and its static assets are available before authentication. Access to production data requires a valid finance passkey session. Keep deployed static files separate from private data and credentials.

| Method and path | Result |
| --- | --- |
| GET /api/finance/planning-session | Current treasurer's actor and workspace UUIDs |
| GET /api/finance/productions | `{ productions }` with each production's ID, revision, and name |
| GET /api/finance/productions/:id | `{ revision, plan }`, with revision 0 and a null plan for an unused ID |
| PUT /api/finance/productions/:id | Saves `{ revision, plan }` and returns the persisted plan and next revision |

Use a new UUID and revision 0 to create a production. Send the revision last read when updating an existing production. A concurrent change returns HTTP 409. Writes require a passkey verification within the previous five minutes. The production plan table stores the workspace's editable budgets.

Build the private frontend with `npm run build:private-planning` and use the resulting `dist/private-planning` directory as `staticRoot`. Set `VITE_PRIVATE_STAGE_ORIGIN` to the planner's bare HTTPS origin at build time to show links back to Bühnenbilder and Aufbau & Prüfung. Optionally set `VITE_PRIVATE_FINANCE_ORIGIN` to the separate finance HTTPS origin at planner build time to open a matching production from its StageHarbour navigation. The links carry the production UUID in the browser fragment. Each service authenticates access independently.

The forecast uses EUR cents, single or multi-tier ticket pricing per performance, free-seat counts and billable hours. Daily rent defaults to dates with performances. Set the number of rental days explicitly when setup or teardown adds chargeable days. Per-ticket charges apply to paid tickets. Adjust terms per booking and copy templates explicitly when accepting an offer. Forecast amounts, readiness tasks, and posted Theaterkasse actuals (linked by optional journal reference for Plan/Ist reconciliation) are stored on the production plan without mutating the immutable journal.
