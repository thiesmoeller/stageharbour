# StageHarbour v3 development workbench

The production-centric workbench opens by default on `dev`. Run `npm run dev:local` for the seeded workspace or `npm run dev` for hosted mode. Open **Beispielproduktion**, then **Bühnenbild 1**. Production and Bühnenbild hashes use IDs and reject a Bühnenbild linked under the wrong production. [ADR 0016](../../0016-production-centric-workbench.md)

**Zuletzt bearbeitet** in the production overview links to recently saved Bühnenbilder. This list is scoped to the current account and workspace in the browser. The production view shows only that production’s entries.

Open **Bibliothek**, search for **Glattwand**, and choose the wall Variante. Move the pointer in the plan to preview snapping, press **R** to rotate, and press **Enter** or click to place. **Escape** cancels the preview. Switch to **Geteilt**, choose a workbench, or open **Ansicht → Fokusmodus**. **Arbeitsbereich zurücksetzen** restores the plan, inspector, pane widths and default display options. The scene uses the existing edit lease, history and autosave.

Use the arrow keys to move the placement preview by 100 mm, or hold **Shift** for 500 mm steps. On wide desktop windows, **Ansicht → Bibliothek links anzeigen** opens the catalogue beside the viewport and keeps the inspector available. **Objekte** opens the tree below the catalogue. The layout check preserved the active inspector field and its unapplied value while rearranging these panes. **Alt+Shift+F** enters and exits focus mode, with an alternate binding and an off setting in **Ansicht**. [Library, tree and inspector](library-tree-inspector.png)

The insertion catalogue displays the geometry, revision, width, depth, height, and stock status of each Variante. It draws thumbnails as the cards come into view. Choose **Einsetzen** or drag the button onto the Grundriss to use the same snap preview and placement. Dropping outside the plan cancels the preview. [Catalogue with four Podest Varianten](catalogue.png)

Use the production navigation to compare two saved **Spielstättenanpassungen**, review **Aufbau & Prüfung** for one Bühnenbild, or open **Dokumente** for issued PDFs and the document studio. In **Bestand → Bauteile**, a part link opens its Bühnentechnik-Designer and returns to the parts list. In the Bühnenbild editor, **Objekte** opens the selectable list alongside the inspector.

The v3 resource shell opens from **Spielstätten**, **Bestand**, and **Bühnentechnik** in the production navigation. Its resource hashes start with `#/next/`. **Ansicht** now has focus, layout reset and larger controls in all three spatial editors. Bühnenbild and Spielstätte also offer side-by-side and stacked splits, with the same 3D canvas across layout changes. Spielstätte keeps its explicit version publication, and Bühnentechnik keeps its explicit revision save. Old resource hashes continue to resolve.

Open **Befehle** in the v3 navigation or editor menu bar. **Strg/⌘+Umschalt+P** and **Alt+Umschalt+P** open the same search when the browser passes the shortcut to the app. Type an action, press **Enter** for the first available match, or use **Down Arrow** and **Tab** to focus a result. **Escape** returns focus to the previous control. Unavailable actions show why they are disabled. Navigation results use the same unsaved-changes confirmation as the rest of the app.

In Bühnenbild, Spielstätte and Bühnentechnik, open **Aktionen**, right-click the viewport, or press **Shift+F10** from the editor. Right-clicking an object in the plan selects it. A right tap in 3D opens actions for the current selection, and a right drag still moves the camera. **F2** opens the same rename command as the editor menu. Spielstätte and Bühnentechnik focus their existing name fields so their save workflows still apply. [Bühnenbild actions](scene-context-menu.png) · [Spielstätte actions](venue-context-menu.png) · [Bauteil actions](part-context-menu.png)

On desktop, **Offene Dokumente** sits in the masthead. The tabs label the document, its scope and its current status. Use **×** to close a tab or open **Befehle** to switch, go to the previous or next document, or close a tab by name. Switching releases the old editor's lease. Returning reloads the document and restores its view, selection, and acknowledged undo history where the saved content still matches. The 12 most recently visited documents keep this state in memory until their tabs close or the app page reloads. Only the active editor mounts its canvases.

In the **Bestand** workbench, select objects in the plan or use **Objekte → Mehrfachauswahl**. **Zuordnungen prüfen** previews fitting free pieces, existing assignments, and shortages for the selection. **Änderungen übernehmen** applies the proposed changes in one undo step. Choose **Zuordnungen lösen** to preview clearing assignments. The match uses the selected Bühnenbild's assignments and the existing Variante and dimension rules. The inspector's **Materialbedarf im Bühnenbild** shows the existing item, count, and hardware demand.

On a narrow touch screen the production tile opens **Crew-Ansicht**. It is also available from production navigation on desktop. Select the Bühnenbild and venue, then use **Plan**, **Bestand**, **Prüfung**, or **Dokumente**. The scoped crew URL works without acquiring a writable scene lease. The mobile editor remains reachable through **Bühnenbild bearbeiten** and returns to that adaptation's crew route. Its properties dock opens as a bottom sheet on narrow touch displays.

The manifest launches `#/next/produktionen` in standalone mode. Chromium derives the application identity from the launch URL without its fragment, which keeps the root and `/preview/` installations distinct. The browser handles installation and the app uses ordinary network loading. The manifest uses the StageHarbour product icon and name. Hosted branding still applies within the application. Windows installation, sign-in in a standalone window, and updating with a dirty session still require a device walkthrough.

The [dev release runbook](cutover.md) records the acceptance checks for the default workbench.

## Baseline and viewport measurements

Measured in Playwright Chromium headless on Linux at 100% CSS zoom with the local seed. The classic build was captured from the working dev tree before the v3 edits, including its in-progress venue-shell changes. The seed contains three walls. Each comparable capture selected the same wall, opened **Eigenschaften**, and used the same view mode and window size. At 1440 × 900 the untouched classic default gave the plan 77.36% of the client with the inspector closed. The v3 default gives it 66.62% with the inspector open. For the same inspector-open task, v3 gains 8.57 percentage points.

| CSS client | Mode | Classic area | v3 area | Change | Drawable pixel change |
| --- | --- | ---: | ---: | ---: | ---: |
| 1920 × 1080 | Plan | 66.98% | 73.75% | +6.77 pp | +140,377 |
| 1440 × 900 | Plan | 58.05% | 66.62% | +8.57 pp | +111,037 |
| 1280 × 800 | Plan | 53.33% | 62.75% | +9.42 pp | +96,497 |
| 1024 × 768 | Plan | 46.01% | 56.93% | +10.92 pp | +85,882 |
| 1920 × 1080 | Split | 65.49% | 72.11% | +6.62 pp | +137,231 |
| 1440 × 900 | Split | 55.35% | 63.54% | +8.19 pp | +106,126 |
| 1920 × 1080 | Focus | | 93.54% | | |
| 1440 × 900 | Focus | | 92.11% | | |
| 1280 × 800 | Focus | | 91.05% | | |
| 1024 × 768 | Focus | | 90.46% | | |

Persistent chrome measured 108 CSS px in classic, 99.5 in v3, and 63 in v3 focus. The Playwright helper clips the SVG and canvas rectangles to scroll ancestors and the client, subtracts the known overlaid toolbars and dock, and counts the remaining area once. The test waits for the 3D canvas to match its resized host. At 1024 × 600 with the root font size increased to 150%, the editor kept the save status and menu fully visible, even with a long German scene title and the filtered issue panel open. The plan retained 37.44% drawable area and the page had zero root scroll in this configuration. [Measurement helper](../../../tests/helpers/workbenchMetrics.ts) · [Enlarged text with warnings](long-label-warnings.png)

[Classic measurements](classic.json) · [v3 measurements](v3.json) · [Classic plan](classic-normal.png) · [v3 plan](v3-normal.png) · [v3 split](v3-split.png) · [v3 focus](v3-focus.png)

Reproduce the v3 capture and exercise local save, reload, and the workspace-file round trip:

```sh
VITE_BASE=/preview/ npm run build:local
WORKBENCH_LOCAL_BUILD=dist/web WORKBENCH_STATIC_PREFIX=/preview \
  npx playwright test tests/browser/workbench-v3.spec.ts
```

The test serves the real built files under the requested path via Playwright. For a saved classic local bundle set `WORKBENCH_LOCAL_BUILD` to that directory, `WORKBENCH_BASELINE=1`, and use the matching `WORKBENCH_STATIC_PREFIX` if it was built under a prefix. Both runs write PNGs and JSON under Playwright's output directory.

### Spielstätte and Bauteil editor measurements

At 1440 × 900 in hosted headless Chromium, Spielstätte gave the drawable plan 66.74% in normal mode and 91.85% in focus mode. Bühnentechnik gave the model canvas 56.24% with both library and inspector open and 90.17% in focus mode. These runs used the pinned-venue wall placement and Tisch option editing fixtures. Both had zero root scroll in these captures. These are v3 normal-versus-focus measurements on each fixture. The classic-versus-v3 comparison above uses Bühnenbild.

[Venue measurements](venue-layout.json) · [Venue screenshot](venue-normal.png) · [Bauteil measurements](part-layout.json) · [Bauteil screenshot](part-normal.png)

### Chromium tab zoom

The local `/preview/` cutover build opened the selected-wall Bühnenbild, Beispielsaal and Tisch in a 1440 × 900 headless Chromium window on Linux. Browser tab zoom changed the measured client size and device pixel ratio. Each fixture had zero root scroll. The visible menu, command palette, save status, and applicable view switch and panel rail stayed inside the client and passed a central hit test. Enter opened focus mode and returned focus to **Ansicht** on exit. The dimensions below are SVG and canvas bounds, including any overlays. [Raw measurements](zoom.json) · [Chromium tab zoom API](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-setZoom)

| Browser zoom | CSS client | Bühnenbild plan | Spielstätte plan | Bauteil canvas |
| --- | --- | --- | --- | --- |
| 100% | 1440 × 813 | 1090 × 716 | 1090 × 716 | 935 × 693 |
| 125% | 1152 × 650 | 802 × 554 | 802 × 554 | 647 × 531 |
| 150% | 960 × 542 | 867 × 446 | 867 × 443 | 907 × 423 |
| 200% | 720 × 406 | 672 × 213 | 672 × 230 | 667 × 248 |

These are default-layout checks. Alternate panes, text enlargement and Windows standalone validation remain open.

## Verification

The full hosted suite passed 107 cases after the branch review fixes. After adding task and viewport commands to the palette, 21 targeted hosted cases passed, and all 15 browser-local cases passed on both the root and `/preview/` builds. The new keyboard scenario preserves an unapplied inspector value across task and viewport changes and verifies that the split command reports insufficient space on a narrow client.

The branch review added regressions for a submitted production form opening its scene, a canceled navigation retaining the unsaved form, and a template resolving its destination in the selected production. The comparison test checks the actual old and new names for an otherwise stationary part. The stock checks cover unavailable inventory data, retry, and leaving during lease acquisition.

Two hosted Chromium windows sharing a login exercised scene and venue writer handoff. The second window opened read-only and sent no scene lease request until the first writer released ownership. This uses Web Locks on HTTPS and localhost. Plain HTTP relies on the existing account-level server lease and revision check. In browser-local mode, each IndexedDB edit reads and updates the current snapshot in one transaction. Two open windows created a scene and edited another, then independently reloaded to verify that both changes survived.

The v3 default passed all 13 browser-local scenarios on both the root and `/preview/` builds. The checks include keyboard placement and editing, the configurable focus shortcut, catalogue/tree/inspector visibility, simulated touch, and guarded Back/Forward navigation. The unit runner passed 89 test files and the hosted integration runner passed 118 tests.

The full hosted suite passed 102 cases and skipped the 13 browser-local cases, which run against a separate static bundle. The subsequent hosted workbench, responsive dock and spatial editor suite passed 19 cases after the issue-filter and menu sizing changes. After the recent-work addition, the hosted workbench, production and account navigation suite passed 11 cases and the local preview suite passed all 13.

A separate installed-app check used Chrome 158.0.8127.107 on Linux with a fresh profile and a disposable hosted workspace. The standalone window signed in, saved a wall, reopened the Bühnenbild link, exported a GLB and signed out. Canceling the browser's close warning preserved an unapplied inspector value. Serving updated HTML left the active window intact. Canceling a reload preserved the edit, and reloading after resolving it opened the updated page. Windows Edge/Chrome and physical touch remain acceptance checks. [Chrome PWA DevTools protocol](https://chromedevtools.github.io/devtools-protocol/tot/PWA/)

The hosted recovery check interrupted one layout save and verified that retry persisted the draft. It then wrote a newer revision through the API and verified that the editor displayed the conflict, kept the local work available for download and protected the newer revision. [Revision conflict](revision-conflict.png)

The v3 performance run used headless Chromium at 1280 × 800 with software WebGL. Across three runs, median time from opening Raumsicht to first draw was 241 ms and median time to the settled scene was 529.4 ms. The 300-object fixture's four-second orbit measured 16.7 ms median and 33.3 ms p95 frame time. The later bundle measurement counted 691.5 KiB gzip for the HTML entry's assets and preloads. [Raw fixture, timing and bundle data](performance.json)

Hosted build and typecheck passed. The unit runner passed 86 test files, and the PostgreSQL integration runner passed 118 tests. The targeted hosted Playwright runs passed 24 tests across the workbench, editor, docks, interactions, lease handling, creation and workspace navigation. The two local Playwright checks passed against the `/preview/` bundle. The local journey covers Back/Forward, catalogue selection, connector snapping, rotation, placement cancellation, a pending inspector field across focus mode, autosave, reload and file backup restoration. The hosted journey checks viewer access, a competing lease holder, loss of a live lease, draft recovery controls and dirty-route cancellation.

The production-navigation follow-up passed 87 unit test files, the hosted build, and the targeted Chromium suites. The follow-up verifies two venue adaptations with an identical SVG viewBox, added-part differences, review navigation on a narrow client, package proof and issue through the existing studio, and Bestand → Bauteil → Bestand. Chromium processed both the root and `/preview/` manifests with the expected identity, launch URL, scope, standalone display, and decoded icon sizes.

The crew follow-up passed four hosted Chromium cases and four local `/preview/` cases, including touch taps via browser emulation, a switch between one 2D and one 3D viewport, labelled stock lookup with the planned finish, viewer access to issued documents without scene writes, and the touch inspector sheet. A separate local check frames an affected object in Raumsicht while keeping the plan hidden. The same 87 unit test files passed. Install and editing behavior on a physical mobile device remain unverified.

The shared spatial shell work passed the hosted venue publishing and Bauteil revision journeys, legacy Designer revision/exports/viewer checks, and existing venue lease tests. The venue journey verifies canvas identity across a split, a hidden 3D view and a direction change, then checks that the original adaptation keeps its pinned venue version after publishing. The Bauteil journey verifies focus and menu undo/redo on a parameter edit, and reads revision 1 after explicitly publishing revision 2.

The command and tab checks cover palette focus return, a hosted viewer's blocked save and history actions, a pending inspector field across a canceled close, a successful close, and browser Back. Hosted switching releases the previous Bühnenbild lease before acquiring the next one. Closing a tab is disabled during an in-flight save, and the autosave test covers disposal with a queued draft. The local measurement output matches the existing v3 viewport measurements with the tab strip in the masthead.

The tab restoration checks exercise a saved Bühnenbild undo step, retained object selection, a zoomed plan and Raumsicht, and clearing retained state by closing the tab. Leaving Raumsicht releases the renderer and its diagnostics context. Hosted tests cover a newer scene revision written while the tab is inactive, venue and Bauteil history after publication, and a restored comparison pair.

The batch stock checks cover keyboard multi-selection, mismatched Varianten, a shortage that leaves one selected object unassigned, canceled previews, one-step undo and redo, clearing assignments, reload, and viewer permissions. The hosted check reads the saved scene and verifies that applying the batch records a single revision. The matching test also exercises a piece that fits two objects, with a second piece that fits only one of them.

The context-menu checks cover focus entry and return, keyboard-only opening, F2, venue wall deletion and undo, Bauteil body deletion from the menu and the keyboard, and a Bühnenbild viewer's disabled mutation commands. The local suite also checks previous-document navigation and closing an inactive tab from the palette.

The dock checks verify keyboard maximize and restore, moving the inspector across the viewport without replacing its pending input, split layout persistence and invalid-layout fallback. The venue canvas survives a round trip through **Blatt-Layout**. Closing an active Bühnenbild returns its live WebGL context count to zero. [Maximized Raumsicht](maximized-stage.png) · [Left inspector](left-dock.png)

## Parity ledger

| Workflow | v3 slice | Coverage or next gate |
| --- | --- | --- |
| Production → venue adaptation | Scope by production and Bühnenbild ID. The overview reuses live previews and existing new, duplicate, copy, rename and template operations. | Local and hosted entry, scope rejection, reload, guarded exit and Back/Forward. Long labels and the remaining production actions still need a focused review. |
| Catalogue → composition | Searchable Variante thumbnails from the resolved meshes, revision, dimensions, and stock availability. Keyboard, click and drag insertion share preview, snapping and undo. | Local tests compare two geometry-backed Podest Varianten, cancel a drag outside the plan, drop the exact Variante, and undo it. Hosted tests cover matching stock before and after assignment. Further 3D manipulation and tool parity checks remain. |
| Presentation | Plan, Raumsicht, split, focus, individual viewport maximize and restore, a resizable dock that can move left, collapsible issues, and an optional wide layout with catalogue, tree and inspector together. One document owns selection and draft across presets. | Measured desktop widths and a 390 px window. Browser checks cover persisted split sizing, pending input in the wide layout, and canvas identity across view switches and the venue sheet editor. Keyboard coverage across task-specific tools remains open. |
| Authority, saves and recovery | Shared stage history, selection and autosave. The route owns the lease and the session maintains it. Pending inspector inputs remain in the mounted panel during layout switches. | Local workspace files, hosted lease and permission paths, and browser and installed-app close warnings. Exercise revision conflicts and pending-field recovery across the remaining tools. |
| Commands | Searchable navigation and editor actions, file and edit menus, and contextual actions in all three spatial editors. Tab controls and palette commands share the navigation and close guards. | Audit remaining task-specific tool commands and cover permission loss and input conflicts across all three editors. |
| Technical, light, stock and verification | Task presets reuse existing controls. The object list selects parts and groups alongside the inspector. Scene, comparison and crew views share filterable issue categories and geometry checks. The editor previews and applies batch stock assignments or removals, lists current demand, and can frame affected objects in plan and Raumsicht. | The local check filters the issues and frames a matching object in Raumsicht. Complete task-specific command parity in P4. |
| Spielstätten, Bestand, Bühnentechnik and documents | Shared compact shell, focus, density, layout reset and dock width in all three spatial editors. Resource routes preserve the v3 context. Frozen document, venue and part publication workflows retain their ownership. | More spatial-editor parity cases remain open. |
| Document tabs | Bühnenbild, Spielstätte, Bauteil and read-only comparison tabs show scope and active status. Only the active editor holds writable state. Open tabs retain viewport state and acknowledged history, and comparison tabs keep the chosen pair. | The same Bauteil opened via Bestand uses the existing canvas. Switching between different spatial documents recreates the active canvases with their remembered framing. Browser reload clears the in-memory state. |
| Mobile, installed desktop and launch | Crew review with one visible viewport, labelled stock search, read-only placement and finish, issue navigation, frozen documents and an editing sheet. Root and `/preview/` manifest metadata. | Simulated touch and Linux installed Chrome passed the checks above. Physical device testing, broader mobile editing parity, Windows standalone release validation, crew walkthroughs and rollout remain open. |

## Dependency choices and outstanding spikes

- **Routing** uses the existing typed hash parser, auth entry and dirty navigation guard. Validate Back/Forward under a pending inspector field and hosted authentication under a prefix before considering a router migration. Compare any router candidate against the current hash implementation with the same tests.
- **Docking** uses CSS grid and a keyboard-adjustable range for pane sizes. The existing dock and 3D canvas are retained when hidden in Bühnenbild and Spielstätte. The two viewports can stack or sit side by side. The part editor retains its authoring canvas in focus mode. The next Dockview spike should mount the same editor surfaces and compare resize, focus, pending-field and WebGL lifecycles against this implementation.
- **Session and tools** use React state, the existing history and Autosave, and the selection and placement transformations already used by the editor. Compare a state-machine dependency once a second tool needs a shared controller. A catalogue query cache can be evaluated independently from editable snapshots.
- **Install and rollout** use the install manifest and the normal browser loading path. Standalone launch, dirty-session update behavior, and owner-reviewed cutover remain open. No service worker was added.
- The full dev build initially stopped on the in-progress venue-shell mesh access. The mesh needed `GeometryPlacement.mesh.positions` and `.mesh.indices`. The existing classic browser helpers also expect placement mode to end after one committed part. Placement now exits on commit in both entry points.
- The next measurement pass should capture default-state proportions, warning and conflict states, long German labels, text enlargement, browser zoom, and timed tasks. Current screenshots document the comparable inspector-open workflow.
