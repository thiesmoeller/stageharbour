# Planner operator security guide

- Existing planner sessions expire after 12 hours or 60 minutes without a session lookup. Background requests count as activity. An expired session requires a fresh login. Passwords and email links remain planner-only.
- Configure an HTTPS origin and, when using Pocket ID, an HTTPS issuer without user information, query or fragment. The callback must be the exact planner origin plus `/api/auth/callback/pocket-id`. Production writes require the configured Origin. Forward it unchanged.
- HTTPS responses enable HSTS for one year on the current hostname. Check the certificate renewal path before rolling out. The planner allows its existing external catalogue hosts, WebAssembly and inline CSS. The isolated finance API denies resource loading.
- Preserve the writable storage volume when using the read-only Compose backend. Compose's database credentials are local development fixtures. Production requires separately managed credentials.
- Configure proxies, gateways and traces to omit URLs with secrets, query strings, cookies, bodies and authorization headers. Planner HTTP logs use route templates. Verify the whole logging path with fictional links after deployment.
