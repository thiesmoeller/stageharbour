# ADR 0016 dev cutover

The base URL and sign-in on `dev` open the production workbench. Its production, venue, stock and Designer routes use one workspace shell. Builds use the repository defaults and the runtime image includes the standalone manifest and icons. Apply the remaining acceptance checks to this application.

## Rehearse on dev

Use the disposable test PostgreSQL instance for hosted checks. The browser test signs in at the base URL and navigates to Bestand and back in the same authenticated workspace. The locally built runtime image contains the manifest and both PNG icons. [ADR regression commands](../../0016-production-centric-workbench.md#81-existing-regression-suite)

```sh
npm run build
npx playwright test tests/browser/workbench-hosted.spec.ts -g 'sign-in opens'

VITE_BASE=/preview/ npm run build:local
WORKBENCH_LOCAL_BUILD=dist/web WORKBENCH_STATIC_PREFIX=/preview \
  npx playwright test tests/browser/workbench-v3.spec.ts
```

For a root local build, omit `VITE_BASE` and `WORKBENCH_STATIC_PREFIX`. Each build above writes to `dist/web`. Build the hosted bundle again before starting hosted checks after a local build.

Before releasing the dev build beyond the preview, run the full suite and review the mandatory acceptance matrix. Record physical touch, Windows installed-app launch and sign-in, save and export, update behavior with a pending edit, desktop zoom, and theatre-user walkthroughs. Review the parity ledger for remaining implementation and verification. Record the product owner's approval with the evidence. Multi-monitor popouts are deferred under A27. [ADR acceptance matrix](../../0016-production-centric-workbench.md#82-mandatory-acceptance-matrix) · [Parity ledger](README.md#parity-ledger)

Test the base URL, sign-in or local seed, a scoped production adaptation, venue publication, Bauteil revision publication, and an issued document. Verify saving a disposable draft and reloading the same scene. Record the build revision and the tested artifact with the acceptance evidence.

## Language and command checks

The browser-only workbench checks ran at both deployment paths, with 16 passing at each. The language journey starts with an unsupported browser locale, uses the English 3D controls, changes to German with an unapplied inspector input, and checks the same scene URL and saved preference after reload. The hosted checks also switch languages in a production form, on a Help deep link, and while the Circle tool is active.

The venue check draws a wall, opens the command palette and checks that Properties appears once. A separate run against the Vite development server used a fresh Chromium profile and recorded no duplicate-key warning or page error in that workflow. Test fixtures cover reused hang-point IDs on distinct trusses through rendering, validation, removal and clipboard paste.

The hosted browser run passed 108 tests. Its 16 local-only tests ran separately at each deployment path. After the parts library, cut list and fixture picker translations, the focused hosted run passed 20 tests. The unit runner passed 91 test files and the PostgreSQL integration runner passed 118 tests.
