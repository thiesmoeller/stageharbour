# Finance threat model

**Finance release status — synthetic data only.** The local browser demo models five fictional members in memory. Its Theaterkasse view discards changes on navigation or reload and never writes to the planner snapshot. The hosted planner excludes both finance demo bundles. The private production planning UI keeps drafts in memory and clears them after 15 minutes without interaction. Neither planner nor calendar has finance API credentials. The separate finance service is constructed in tests. The private production planning API can persist budgets in the dedicated PostgreSQL database when explicitly configured. The test service uses fictional data. Production enrollment, hosting and database connections require deployment configuration. Do not mount it under the planner, attach the planner database, or import genuine receipts.

## Threats and verification register

Use [OWASP ASVS 5.0](https://asvs.owasp.org/) Level 2 plus relevant Level 3 identity and financial requirements as review targets. This register records initial coverage. Full requirement mapping, independent verification and risk acceptance remain outstanding.

| Threat | Implemented control and evidence | Required before live finance |
| --- | --- | --- |
| Lost device or compromised email | Separate WebAuthn RP, user verification, one-use challenges, cookie isolation, absolute and idle limits. See tests/finance-passkeys.test.ts and tests/finance-access.test.ts | Private gateway with per-device revocation, per-account and per-device throttling, independently verified enrollment and recovery |
| Former member or untrusted planner admin | Fresh finance directory lookup and revision checks. Receipt tests exercise actor binding and workspace separation | Directory implementation, two-person privilege grants and recovery, device inventory, prompt offboarding and member notifications |
| Malicious uploads or stolen files | Per-object authenticated encryption, validation and scanning gate, audit before download. See tests/receipt-vault.test.ts | Isolated inspector, private immutable object store, external key management and independent audit sink. Follow [vault requirements](../../src/server/finance/receipts/README.md) |
| Double payment or altered history | Balanced immutable submissions, independent approvals, forced RLS, unique request keys and reversals. See [journal test procedure](../../finance/README.md) | Verify beneficiary and account ownership, bind service identity to database actor, restrict full journal reads to authorised finance staff, independently sign and retain checkpoints |
| Secret disclosures through web clients | Demo state excluded from planner backups, feedback and calendar exchange. See tests/http-security.test.ts | Review proxy and application logs, export access, browser cache and sensitive client state on sign-out |
| Compromised application or build | Compose runtime restrictions, scoped CI permissions, image SBOM and provenance settings | Isolate runtime identities, restrict egress, scan source, secrets, dependencies and images, sign and verify releases. A compromised running service could still access authorised plaintext |
| Data loss or malicious administrator | Local tests use disposable databases | Separate backup credentials, immutable encrypted offsite copies, protected recovery keys and successful restore exercise |

## Private service contract

Use a separate private HTTPS hostname and a dedicated single process. The in-memory challenge and session stores deliberately invalidate all sessions on restart. Do not load-balance multiple instances without a shared atomic challenge and revocation store. Keep cross-origin access disabled. Accept only gateway-authenticated devices and enforce limits before accepting request bodies.

The directory must map a discoverable credential to one active workspace member, verify the user handle, count independent enrolled authenticators and change the enrollment revision on permission or credential changes. Persist counter checks atomically. The finance service accepts neither planner roles nor planner authentication cookies. Privileged users need at least two enrolled authenticators. Fresh authentication for sensitive actions lasts five minutes. Sessions expire after 15 minutes idle or eight hours total.

Use POST /api/finance/passkey to issue the challenge, POST /api/finance/passkey/verify to verify an assertion, and POST /api/finance/logout to revoke the session. POST /api/finance/receipts accepts a raw PDF, PNG or JPEG up to 10 MiB. GET /api/finance/receipts/:id downloads an audited attachment. Providing an explicit journal adapter enables the [journal write API](../../finance/README.md). The service has no default adapters. Missing, invalid or inactive credentials must never trigger a planner fallback.
