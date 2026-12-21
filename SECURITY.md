# StageHarbour security boundaries

## Integrated Group Finance (hosted workspace)

StageHarbour includes a hosted-only **Group Finance** module (`/api/workspaces/:workspaceId/finance/*`, `#/next/finance`, and opt-in MCP finance tools) sized for small amateur theatre groups:
- **Never exposed in local/public demo mode:** Group Finance is excluded from `VITE_LOCAL_MODE`, workspace exchange/backup bundles, and public feedback telemetry.
- **Explicit roles & least-privilege MCP:** Access requires an explicit per-workspace finance role (`member`, `treasurer`, `auditor`) managed by workspace administrators. MCP tokens (PAT and OAuth) default to `financeScope = 'none'` and must explicitly opt in to `finance:read` or `finance:write`.
- **Immutable ledger & pragmatic 4-eyes:** Posted ledger entries are never updated or deleted; corrections use linked `reversal` (Storno) entries. Reimbursements submitted by non-treasurers or above the configured threshold require approval by a different person (`approvedByUserId !== submittedByUserId`).
- **Receipts (Kassenzettel):** PDF, PNG, and JPEG uploads (up to 10 MiB) are validated by magic bytes, hashed with SHA-256, stored privately outside public routes, optionally encrypted at rest with AES-256-GCM when `FINANCE_RECEIPT_KEY` (64 hex chars) is set, verified on download, and served with `Cache-Control: no-store` and `Content-Disposition: attachment`.
- **Hash-chained audit trail:** Every finance write (roles, settings, dues, recurring costs, entries, approvals, rejections, reversals, receipt uploads) and every receipt download is appended to `finance_audit_event` with actor, channel (`session` / `mcp_pat` / `mcp_oauth`), token ID, structured payload, and a per-workspace SHA-256 hash chain verifiable from the Audit Trail tab and `list_finance_audit`.

## Legacy isolated finance service & local Theaterkasse demo

**Local demo — synthetic data only.** The local browser demo models fictional members in memory. Its Theaterkasse view discards changes on navigation or reload and never writes to the planner snapshot. The hosted planner excludes both finance demo bundles. The optional standalone finance service (`src/server/finance/service.ts`, `finance/001..003_*.sql`) remains available for deployments requiring a separate PostgreSQL cluster and WebAuthn-only origin.

## What changes for planner operators

- Existing planner sessions expire after 12 hours or 60 minutes without a session lookup. Background requests count as activity. An expired session requires a fresh login. Passwords and email links remain planner-only.
- Configure an HTTPS origin and, when using Pocket ID, an HTTPS issuer without user information, query or fragment. The callback must be the exact planner origin plus `/api/auth/callback/pocket-id`. Production writes require the configured Origin. Forward it unchanged.
- HTTPS responses enable HSTS for one year on the current hostname. Check the certificate renewal path before rolling out. The planner allows its existing external catalogue hosts, WebAssembly and inline CSS. The isolated finance API denies resource loading.
- Preserve the writable storage volume when using the read-only Compose backend. Compose's database credentials are local development fixtures. Production requires separately managed credentials.
- Configure proxies, gateways and traces to omit URLs with secrets, query strings, cookies, bodies and authorization headers. Planner HTTP logs use route templates. Verify the whole logging path with fictional links after deployment.

## Threats and verification register

Use [OWASP ASVS 5.0](https://asvs.owasp.org/) Level 2 plus relevant Level 3 identity and financial requirements as review targets. This register records initial coverage. Full requirement mapping, independent verification and risk acceptance remain outstanding.

| Threat | Implemented control and evidence | Required before live finance |
| --- | --- | --- |
| Lost device or compromised email | Separate WebAuthn RP, user verification, one-use challenges, cookie isolation, absolute and idle limits. See tests/finance-passkeys.test.ts and tests/finance-access.test.ts | Private gateway with per-device revocation, per-account and per-device throttling, independently verified enrollment and recovery |
| Former member or untrusted planner admin | Fresh finance directory lookup and revision checks. Receipt tests exercise actor binding and workspace separation | Directory implementation, two-person privilege grants and recovery, device inventory, prompt offboarding and member notifications |
| Malicious uploads or stolen files | Per-object authenticated encryption, validation and scanning gate, audit before download. See tests/receipt-vault.test.ts | Isolated inspector, private immutable object store, external key management and independent audit sink. Follow [vault requirements](src/server/finance/receipts/README.md) |
| Double payment or altered history | Balanced immutable submissions, independent approvals, forced RLS, unique request keys and reversals. See [journal test procedure](finance/README.md) | Verify beneficiary and account ownership, bind service identity to database actor, restrict full journal reads to authorised finance staff, independently sign and retain checkpoints |
| Secret disclosures through web clients | Demo state excluded from planner backups, feedback and calendar exchange. See tests/http-security.test.ts | Review proxy and application logs, export access, browser cache and sensitive client state on sign-out |
| Compromised application or build | Compose runtime restrictions, scoped CI permissions, image SBOM and provenance settings | Isolate runtime identities, restrict egress, scan source, secrets, dependencies and images, sign and verify releases. A compromised running service could still access authorised plaintext |
| Data loss or malicious administrator | Local tests use disposable databases | Separate backup credentials, immutable encrypted offsite copies, protected recovery keys and successful restore exercise |

## Private service contract

Use a separate private HTTPS hostname and a dedicated single process. The in-memory challenge and session stores deliberately invalidate all sessions on restart. Do not load-balance multiple instances without a shared atomic challenge and revocation store. Keep cross-origin access disabled. Accept only gateway-authenticated devices and enforce limits before accepting request bodies.

The directory must map a discoverable credential to one active workspace member, verify the user handle, count independent enrolled authenticators and change the enrollment revision on permission or credential changes. Persist counter checks atomically. The finance service accepts neither planner roles nor planner authentication cookies. Privileged users need at least two enrolled authenticators. Fresh authentication for sensitive actions lasts five minutes. Sessions expire after 15 minutes idle or eight hours total.

Use POST /api/finance/passkey to issue the challenge, POST /api/finance/passkey/verify to verify an assertion, and POST /api/finance/logout to revoke the session. POST /api/finance/receipts accepts a raw PDF, PNG or JPEG up to 10 MiB. GET /api/finance/receipts/:id downloads an audited attachment. Providing an explicit journal adapter enables the [journal write API](finance/README.md). The service has no default adapters. Missing, invalid or inactive credentials must never trigger a planner fallback.

## Release and incident procedure

1. Record processing purposes, responsible people, access decisions, retention periods, processors, deletion and member access procedures. Collect no banking credentials, medical explanations or card data. Confirm applicable retention obligations with HTS's adviser.
2. Run the build, unit tests, isolated journal SQL suite, planner integration tests and browser journeys. Exercise real gateway and storage adapters with synthetic fixtures. Resolve high and critical findings and arrange independent review and authorised testing in staging.
3. Archive encrypted database changes and versioned receipt objects to target at most 15 minutes of loss. Verify backups daily. Quarterly, restore both into a clean private environment with two operators. Reconcile balances, approvals, object identifiers, authenticated decryption, permissions and external checkpoints. Record elapsed time against a four-hour recovery target. Exercise key recovery twice yearly.
4. Before launch, record evidence, remaining risks and named approval. On suspected compromise, disable gateway access, revoke sessions and affected credentials, preserve independent evidence, assess affected people and information, and invoke the group's incident and notification process. Restore only from verified data and recheck permissions before reopening.
