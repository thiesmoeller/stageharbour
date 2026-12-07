---
status: proposed
---

# Make StageHarbour a production-centric, command-driven workbench

**Date:** 2026-12-04\
**Revision:** 2 — desktop application experience and screen-space efficiency (2026-12-04)\
**Reviewed baseline:** `dev`, `257facbacbab8d6e89b06a8f59a8e2789a826177`, package version `1.1.1`\
**Scope:** UX, frontend architecture, implementation strategy and acceptance gates.\
**Intended location:** `docs/adr/0016-production-centric-workbench.md`

StageHarbour has evolved from a stage-layout editor into a theatre production planning system with reusable Bauteile, physical Bestand, venue adaptations, lighting and issued construction documents. The proposed decision is to replace the page-centric interaction model with a production-centric application shell and shared, task-oriented spatial workbench. Keep the existing TypeScript domain model, owned rendering pipeline and persistence contracts; reorganise their frontend orchestration around scoped document sessions, typed commands and explicit tool lifecycles rather than introduce another CAD framework or rewrite the backend.

This ADR records the target architecture and the implementation contract for coding agents. Proposed dependencies are candidates to validate, not permission to install every package immediately. The product owner can accept the direction by adopting this ADR; subsequent implementation must satisfy its gates. Revision 2 explicitly prioritises a professional PC application experience and efficient use of screen space, following product-owner feedback. The numerical budgets and specific packaging choices below are proposed engineering acceptance targets, not measurements of the current application.

## 1. Context and motivation

The product promise is **“One production. Many stages.”** A theatre group designs scenery, reuses physical stock, adapts the design to different Spielstätten and gives the crew a stable construction plan. The primary audience is not exclusively CAD experts. Occasional users need to achieve a result without learning the application's internal object model, while experienced technicians need precise and efficient spatial editing.

The existing capabilities are substantial: production and Bühnenbild management, millimetre plan editing and linked Raumsicht, venue geometry and constraints, direct Bauteil modelling and Varianten, connectors and joints, physical stock and finishes, Hängeplan and Lichtlooks, braces and ballast, cables and dimensions, document studio and construction-plan revisions, glTF/MVR exchange, permissions and editing leases, hosted and browser-local operation.

The design must support creative exploration and technical preparation equally well. A production is the durable context; the current document and task determine available commands. Users should not have to navigate the organisation of React components or learn database entities to complete theatre work.

### Evidence and limits

This ADR is based on the uploaded `dev` archive, source inspection and the repository's existing UX/design documentation, not a new running-app audit. The older `docs/ui-ux-review.md`, `docs/release-ui-ux-review-2026-09-27.md`, `docs/pdf-export-ux-review.md`, `docs/planner-controls-review.md` and `docs/planner-current-state-review.md` provide context; they describe earlier snapshots and must not be treated as a current defect list. The code already incorporates a number of earlier fixes (hash routes, production creation actions, pending-form handling, narrow editor modes, persistent dock and document studio). The next change should be systemic, not a replay of those fixes.

| Current source (relative to `src/client/`) | Observation | Implication / action |
| --- | --- | --- |
| `editor/Plans.tsx` (523 lines) | Production list groups scenes and includes creation, copy, rename, templates and package operations; `Neue Produktion` and additional-layout actions already exist. | Extract dedicated production overview and scoped actions, do not claim creation is absent. |
| `workspaceRoutes.ts` | Hash routes already identify stage layouts, venues, Bauteile and other destinations, but no production-detail route. | Add production context and stable links; preserve existing hashes and guards. |
| `editor/Editor.tsx` (1,441 lines; 41 textual `useState` occurrences including import) | Owns history, selection, preview, pointer gestures, save/recovery, warnings, tools and composition. | Split by ownership, not arbitrary line count. Keep proven geometry operations. |
| `editor/EditorDock.tsx` | One persistent dock exposes one active panel among properties, library, lighting and display; hidden panes stay mounted for pending input. | Enable useful simultaneous panels; protect pending input through lifecycle changes. |
| `editor/PartInspector.tsx` | Technical property/finish forms use pending-apply handling. | Prefer direct manipulation and consistent field commit policy; preserve genuinely atomic Apply workflows. |
| `editor/Bestand.tsx`, `designer/Designer.tsx` (903 lines) | Stock and parts list are separate from the direct modeller; designer has its own editing shell and tools. | One resource entry point and common interaction conventions; maintain separate documents and revision scopes. |
| `editor/RecipientDocumentWorkspace.tsx` (489 lines) | Document studio is its own workspace. | Integrate entry points, document scope and navigation; reuse proof/export pipeline. |
| `editor/Editor.tsx`, `plan-status` | Resolution, overlap, keep-clear and overhead warnings rendered under plan. | Expose issues in either viewport with selection, framing and relevant actions. |
| `editor/autosave.ts`, `usePendingApplyForm.ts`, `dirtyRouteChange.ts`, `useEditingLease.ts` | Existing persistence, conflict and dirty-state machinery is intentional. | Reuse/extract; do not replace with a generic client-cache mutation. |
| `stage/StageCanvas.tsx`, `stage/renderer.ts`, `stage/geometryCache.ts` | Application-owned Three.js rendering and existing geometry caching. | Preserve rendering seam and measure canvas lifecycle when docking. |

Additional desktop layout findings from the same source snapshot:

| Current source | Verified layout choice | Redesign action |
| --- | --- | --- |
| `main.tsx` and `workspace.css` (`.workspace`, `.workspace-heading`, `.workspace-navigation`) | Non-editor workspace uses a centred max-width 1500px container with 30px vertical margins; navigation buttons use 18px × 20px padding and a 24px navigation margin. | Replace page navigation with persistent compact desktop navigation, using the full client area for production and resource tables. |
| `workspace.css` (`.app:has(.editor)`, `.masthead`, `.editor-heading`, `.workspace-commandbar`, `.workspace-feedback`, `.workspace-statusbar`) | Editor already uses `100dvh` and hides the workspace heading/navigation/footer. It retains a masthead, heading, command and feedback rows, and status bar; empty feedback has separate styling. | Keep the existing full-height intent; consolidate chrome, collapse empty feedback and stop duplicating context and actions. Verify effective computed dimensions, not merely CSS declarations. |
| `workspace.css` (`.editor`, `.editor-grid`, `.editor-views`, `.plan-canvas`, `.stage-canvas`) | Editor has a 76px left offset for the tool rail, a 300px default inspector grid column, viewport padding and internal overflow; SVG and 3D canvas have 300px/260px minimum heights respectively. | Use compact task-specific tools, flexible docks and a viewport that fills its allocation. Collapse panels or switch to one view when constrained instead of forcing the entire application to scroll. |
| `designer/designer.css` (`.designer-shell`, `.designer-commandbar`, `.model-tool-rail`) | Designer already implements compact full-height application patterns; its tool buttons have a 64px width. | Reuse the effective patterns and align them with the shared workbench rather than introduce another shell. |

These are static source observations, not measured pixel losses or proof that a particular element is always visible. P0 must capture actual rendered layouts at each target size and zoom level. The product owner explicitly reports inefficient use of current screen space; the migration must demonstrate a measurable improvement.

Line counts are snapshot locators, not quality targets. Source inspection alone does not establish frequency or severity of user difficulties. No current browser benchmark, dependency compatibility run, new crew study or accessibility audit has been performed for this proposal.

## 2. Goals and non-goals

Goals:

- Make common theatre workflows discoverable and short, especially first production, placement, adaptation, stock assignment, issue resolution and issuing plans.
- Keep the production, selected venue adaptation/Bühnenbild, document scope, edit authority and save status legible at all times.
- Use direct manipulation with precision entry as a primary interaction. Reveal advanced tools and technical metadata only when relevant.
- Establish consistent interaction rules for Bühnenbild, Spielstätte and Bühnentechnik-Designer; reuse commands and components while respecting domain-specific editing operations.
- Make PC editing feel like a native professional application: full-window, dense but legible, with compact chrome, useful viewports, keyboard shortcuts, document tabs and predictable docks. Screen-space efficiency is an acceptance criterion, not a cosmetic preference.
- Make mobile useful on stage, not just a desktop layout compressed onto a phone; use a distinct presentation shell over the same runtime.
- Preserve existing feature coverage, persisted data, explicit revision semantics, permissions and both deployment modes.
- Build a testable architecture that agents can implement incrementally and that can later expose safe semantic operations to automation.

Non-goals: changing frontend framework or programming language; replacing the geometry or rendering engine; changing backend/database solely for UI; introducing cloud sync, CRDTs, real-time co-editing, a lighting console, structural safety certification, a general-purpose CAD/PLM system or an MCP server in this migration. New crew checklists, change-transfer automation and any new persistent issue dispositions are follow-on features, not hidden requirements for the first UI cutover.

## 3. Decision: product interaction architecture

### 3.1 Alternatives considered

| Alternative | Strength | Reason not selected |
| --- | --- | --- |
| Incremental visual refresh of existing pages | Low migration cost | Leaves fragmented tool, document and navigation models intact. |
| CAD-first shell (SketchUp/Vectorworks style) | Efficient for experienced spatial designers | Makes general production and crew work secondary; risks overwhelming occasional users. |
| Linear guided production wizard | Approachable for initial creation | Creative and technical work is iterative, not a mandatory ordered process. |
| **Production-centric workbench** | Permanent production context with task-specific tools and free switching | Selected; costs shared runtime and coordination work but suits both audiences. |
| Full frontend/backend rewrite or external CAD framework | Freedom to redesign | Discards tested domain and persistence decisions, increases regression risk; contradicts owned-editor direction. |

Use familiar interaction patterns from direct-modelling tools, contextual design inspectors and engineering workbenches, not their product complexity. Guided flows are useful for first production and explicit adaptation, not a compulsory workflow.

### 3.2 Information architecture

German UI remains the default. Use `CONTEXT.md` vocabulary. Proposed hierarchy (labels can be refined during usability tests):

```text
Arbeitsbereich
  Übersicht / zuletzt bearbeitet
  Produktionen
    <Produktion>
      Produktionsübersicht
      Bühnenbilder
        <Bühnenbild / Spielstättenanpassung>
      Spielstättenanpassungen (Vergleich / Tournee)
      Aufbau & Prüfung
      Dokumente
  Spielstätten
    <Spielstätte> / Versionen / Designer / Berichtsvorlagen
  Bestand
    Bauteile / Varianten / Revisionen / Bühnentechnik-Designer
    Bestandsstücke
    Stückzahlen / Beschwerung
    Oberflächen / Materialien (where existing ownership permits)
  Bühnenbildvorlagen (shared, accessible from production creation too)
  Hilfe / Konto / Verwaltung (permission-dependent)
```

The resource home remains **Bestand** per ADR 0005 and `CONTEXT.md`; a navigation label such as “Bauteile & Bestand” may aid discoverability but does not rename the bounded context. Bauteile, Varianten and Bestandsstücke are not interchangeable. The Bühnentechnik-Designer is opened from the corresponding Bauteil and can still be entered directly. Shared venue and stock resources do not become owned by a production.

Production overview shows real stage-layout previews, venue names, pinned versions, meaningful status, recent work, and contextual actions. Separate create production, create Bühnenbild, duplicate and adapt to another Spielstätte. Start with existing API semantics: if creating a production also requires its initial Bühnenbild, the guided creation flow should explain it rather than invent a new empty-production endpoint. Do not equate “Tournee” with scheduling, reservations or performance dates absent domain support.

Suggested canonical navigation (final path naming may vary):

```text
#/produktionen
#/produktionen/:productionId
#/produktionen/:productionId/buehnenbilder/:sceneId
#/produktionen/:productionId/anpassungen
#/produktionen/:productionId/pruefung
#/produktionen/:productionId/dokumente
#/spielstaetten/:venueId
#/bestand/bauteile/:partId
```

Use current IDs, not user-editable names. Validate that the selected stage layout belongs to the production and workspace. Resolve legacy `#/szenen/:id`, `#/designer/:id`, and existing routes without losing deep links. Preserve account-entry and auth callback hashes, dirty navigation guards, Back/Forward, reload, browser-local static hosting (including GitHub Pages `/preview/`), branding and permission behavior. Do not depend on server-side URL rewrites for demo builds. Tabs/panels that need a shareable location use URL state; ephemeral view preferences do not pollute the URL.

### 3.3 One spatial editor with task-oriented workbenches

Keep a single Bühnenbild document session while switching workbenches. Each workbench declares visible commands, default panels, relevant inspector sections and display layers; it must not copy, reload or fork the authoritative document.

| Workbench | Primary intent | Tools / panels |
| --- | --- | --- |
| Bühnenbild | Compose the scenery | Visual insertion library, selection, move/rotate, supported size changes, groups, finishes, 2D/3D views |
| Technik | Prepare technical layout | Braces, ballast, joints/Verbinder, supported dimensions, cable routes, supporting surfaces, technical lists |
| Licht | Design looks and plan lighting | Fixture selection, aim, Lichtlooks, preview light board; clearly identify venue-owned editing |
| Bestand | Match design to physical pieces | Stock labels, fitting stock items, variants, counts, shortage/assignment information, batch operations |
| Prüfung | Inspect issues | Filterable warnings, affected objects, frame/locate, relevant fix commands and explicit limitations |

These are task presets, not access-control roles. All existing commands remain discoverable where permission and capability allow; a user must not guess a mode to find a basic action. Cross-workbench selection is stable for objects that still exist and are meaningful in the target context. Changing workbench cancels or resolves active gestures and pending fields according to the policy below. The preview board is not a console.

Desktop default follows the application-shell contract in §3.7: compact application menu and document/workbench context, collapsible left library/object tree, maximised usable viewport area, selection-specific right inspector, collapsible issue dock and compact status strip. Default to one well-sized canvas on constrained displays; 2D + 3D is an explicit choice, with shared selection and committed/preview geometry. Provide stable predefined layouts, optional advanced docking and “Arbeitsbereich zurücksetzen”. No compulsory floating or draggable panels for novice users.

### 3.4 Direct manipulation and component discovery

- Visual, searchable insertion catalogue with thumbnails, name, actual Variante dimensions, relevant availability and revision information; recent/favourite items are optional local preferences. A placeholder/one-off part remains available. Do not silently substitute a newer revision or a non-owned variant.
- Choose component → see ghost placement → snap/rotate → click or keyboard confirm → optionally repeat. Escape cancels. Use existing snap and connector rules and communicate why a target is valid or invalid. A visual snap is not an implicit joint unless the existing domain command defines that relationship.
- Select directly in plan, Raumsicht or object tree; use drag handles for move/rotate and supported push/pull. Provide exact millimetre and angle entry, visible snapping settings and numeric alternatives to drag/touch. Never let a free dimension bypass a geometry-backed catalog Variante, notably ADR 0015 Podeste.
- Inspector shows selection-specific common fields first; advanced options, attributes and technical fields are progressively disclosed. Handle multi-selection, mixed values and unsupported operations explicitly; never display a mixed value as zero.
- Make stock assignment possible after design. Batch operations preview affected objects and incompatible/short stock before committing, using existing fit and stock-demand logic. Do not invent reservation semantics or count repeated use across Bühnenbilder incorrectly.
- Preserve the model-first direct geometry workflow for Bauteile: draw, shape, then expose appropriate Optionen. Legacy formula UI remains only where the current model requires it. Follow ADR 0014's supersession of formula-body storage for geometry-backed parts.
- Surface tool hints next to the relevant action, consistent icons plus labels/tooltips, German terminology, keyboard commands and accessible alternatives. Context menus and command palette supplement, not replace visible primary controls.

### 3.5 Touring, construction and issue workspaces

Make adaptation comparison a first-class experience: choose source/destination, show both plans at comparable scales, list differences in placement/orientation, added/removed parts, inventory demands, venue constraints, pinned version and issued plan revision. Distinguish reliable identity-based matches from inferred matches and unmatched objects. Initial release may compare existing snapshots without any new write endpoint. Later explicit transfer requires a reviewed diff, stable identity mapping, conflict detection and its own validated transaction; never propagate changes automatically (ADR 0001).

Build a common issue projection from existing resolution, overlap, keep-clear, overhead, stock and other supported checks. An issue has a stable key within its source scope, category, severity where meaningfully defined, message, related object/constraint references and optional navigation/fix action. Keep affected-object highlighting and frame-to-issue available in both views; list remains usable when geometry cannot resolve. Warnings must survive workbench changes and not depend on plan being mounted. Do not imply that absence of a warning is proof of safe rigging, structural adequacy or regulatory compliance. Persistent acknowledgement, suppression, sign-off or approval semantics require separate domain decisions; do not add them as decoration.

Document studio becomes reachable from the production and adaptation without losing the source context. Reuse report templates (venue-owned), draft/proof workflow, export/package controls and frozen construction revisions. Distinguish preview, draft and issued artifacts. Never render a frozen revision using current mutable Bauteile or venue geometry. No export button may imply that a pending or failed edit is part of an issued PDF. Preserve existing glTF/MVR flows and available layer settings; do not create new formats during migration.

### 3.6 Mobile

Default to a purpose-built crew/read-and-review shell: choose production and adaptation, open one plan or Raumsicht, search labelled stock, inspect placement/orientation/finish, see current warnings and open available issued documents. A bottom navigation or simple task list with large touch targets is preferable to a miniature desktop dock. Where editing is supported, use a single active canvas and a contextual drawer/sheet; preserve precise input, cancellation and save status. Existing mobile editing workflows must remain reachable until an agreed equivalent exists. Do not enable privileged editing by changing navigation.

Assembly instructions can initially use existing data and documents. Persistent checklists, QR stock lookup, completion tracking, offline hosted editing and crew sign-off are separate enhancements; do not fake those with local presentation state or promise them as existing capabilities.

### 3.7 Desktop application shell — full-window and viewport-first (revision 2)

**Decision:** treat StageHarbour on a PC as a professional application that runs on the web, not a responsive website with an embedded editor. This applies to production navigation, Bestand, Spielstätten, document studio and all spatial editors. The desktop and crew/mobile shells are different presentations of the same capabilities, commands, domain model and persistence. Do not fork business logic by device. Choose layout according to available client width/height, input capabilities and explicit user preference; a touch-enabled laptop is still a usable desktop. Keep an accessible compact fallback for narrow or short windows and browser zoom.

Target hierarchy (German menu labels illustrative; do not copy another application's branding):

```text
┌─ StageHarbour ─ Datei · Bearbeiten · Ansicht · Werkzeuge · Hilfe ─────┐
├─ Document tabs / production + adaptation context / workbench switch ──┤
│T│ Object tree / library │ 2D plan / 3D viewport(s) │ Inspector        │
│o│                       │                        │                  │
│o│ Resizable / collapsible│  Selection + previews  │ Common fields    │
│l│                       │                        │ Advanced on demand│
│s│                       ├─ Issues / Stückliste (collapsible) ────────┤
├─ Save / lease status · selection · grid · snap · active view scale ──┤
```

The diagram denotes logical regions, not mandatory separate rows. Combine menu, title/context and command controls where this saves space; document tabs are only necessary when there are open documents. Do not recreate an OS title bar or window controls in an ordinary browser. A menu bar is useful for secondary commands; basic creation, selection, placement and viewport controls remain visible and discoverable. Avoid a tall ribbon, hero headers, page breadcrumbs duplicated across panels, decorative cards around canvases, persistent explanatory text and empty notification rows. Use concise tooltips and contextual help instead. Do not hide dirty, conflict or read-only states to achieve density.

#### Desktop layout and density contract

- Root desktop shell fills the available app client area (`100dvh` or equivalent flex/grid root; use `min-width: 0`, `min-height: 0` on shrinking children). No body/page scroll, centred content max-width, editor outer margins or footer in editing mode. Individual tables, inspectors and library panes scroll locally; viewports pan/zoom as spatial canvases. Non-editor workspace lists should use available width rather than fixed marketing-page containers. Text-heavy help/authentication may keep a readable maximum width.
- Persistent chrome should use compact rows, not accumulated page headers: indicative CSS-pixel sizes at 100% zoom are 28–32px application/menu row, 28–36px document/context row (combine with workbench controls where possible), 28–32px optional tool/viewport row and 22–26px status bar. Tool rail 36–44px, default left dock 180–220px and right dock 240–280px on 1440px+ client widths. These are starting ranges, not hard sizes at increased text scale. Do not reserve empty rows. Use a single status source and a compact issue counter when no issue panel is open. Critical messages must remain available, with accessible announcements and explicit recovery actions.
- Default compact controls around 28–32px, 13–14px readable interface text, small gaps (4–8px) and flat section separators rather than padded cards. Use compact tables, aligned numeric fields, tabular numerals and progressive disclosure. Provide comfortable density preference; keep contrast, focus indicators, readable text and sufficient pointer targets. Touch uses larger targets (aim for 44 CSS px); never shrink mobile to satisfy desktop budgets. At increased zoom or OS scaling, allow more space or switch layout rather than clip controls or force tiny type.
- Canvas-first mode (`Ansicht → Fokusmodus`, plus a configurable shortcut): collapse sidebars, issue dock and nonessential command rows; retain essential tool cancellation, read-only/save/conflict status and a clear restore action. This is an application layout mode, not a requirement for browser Fullscreen API or PWA installation. Browser fullscreen may be offered separately where supported. Restore prior dock layout and focus without data loss.
- Use one normal preset for newcomers with a primary viewport and a compact inspector; library/tree share a left region or use a temporary searchable drawer on constrained widths. Provide `Bühnenbild`, `2D + 3D`, `Licht`, `Prüfung` and `Fokus` presets, adapting to size. On large displays allow library and tree together, horizontal/vertical splits, multiple visible panels and maximise/restore for an individual viewport. Do not open unnecessary panels simply because space is available. The stage must remain the dominant area.
- Issues, Stückliste and history (where exposed) occupy a collapsible bottom dock or selectable side panel. Show a compact persistent summary and navigate to affected objects; do not put a long list beneath a mandatory full-height canvas. Inline errors within inspectors remain next to affected fields.
- Production/resource workspaces use the same persistent application shell: compact navigation rail/sidebar, searchable lists/tables, contextual details, resizable split panes where useful. Avoid full-page transitions for opening a detail or changing a common property. Retain deep links and browser history for navigable resources.
- Separate global navigation (workspace/production/resources), document tabs (open documents), workbench switch (task/tool preset), and view controls (2D/3D/camera). Each has one owner and a clear meaning. Never present the same action in three permanent rows merely to fill space. Show current production, adaptation, revision where relevant and edit authority once, with full names accessible when truncated.

#### Docking, documents and multiple monitors

Use Dockview if the P1 integration gate passes; otherwise implement fixed, resizable split panes with CSS grid/flex and keep the panel API independent of docking implementation. Panel identity, document identity and viewport identity are separate. A view can be hidden, maximised, moved or recreated deliberately without closing the underlying session. Keep 2D and 3D linked by selection and preview; camera and zoom remain per viewport. Support layout presets, collapse/reopen, resize and reset via keyboard as well as mouse; drag is optional. Persist a versioned layout separately from domain data, scoped to the appropriate user/workspace and responsive class; on incompatible version, invalid panel, missing capability or off-screen placement, restore a safe preset. Do not persist dirty document state in a docking layout.

Document tabs are the target desktop model, but enable simultaneous writable documents only after §5.2 isolation gates. Initially permit one active writable session plus permitted read-only tabs/comparison; switching writable scope must follow existing dirty/lease rules. Tabs show name, scope, read-only and dirty status; close is an explicit guarded action; opening an already-open editable document selects its existing session. Do not open a second writer through a tab or window.

Optional later desktop popouts enable a second monitor for 3D audience view or lighting. Validate Dockview browser-window/portal behavior, pop-up blockers, same-origin/auth handling, resizing/DPR, WebGL disposal, keyboard focus, child-window close/reconnect and parent shutdown. No second authoritative document copy, duplicate lease or cross-window write path; begin with read-only projections driven by the owning session. A denied or closed popout restores the panel to its dock. Multi-monitor capability is a target extension, not a P1/P2 or initial-cutover prerequisite.

#### Desktop command conventions

Use the single command registry (§5.3) to drive application menus, context menus, toolbar, command palette, shortcuts and accessible actions. Default bindings to verify against browser/platform reservations and existing tool behavior:

| Input | Intended command / guard |
| --- | --- |
| Ctrl/Cmd+S | Save/flush current permitted document operation; preserve explicit publish/proof semantics, never publish implicitly. |
| Ctrl/Cmd+Z; Ctrl+Y or Ctrl/Cmd+Shift+Z | Document undo/redo when the document owns focus; native text-field undo when editing text. |
| Ctrl+Tab / Ctrl+Shift+Tab | Desired next/previous application document, only if not browser-reserved; provide accessible in-app alternative (e.g. command palette/tab list). |
| Ctrl/Cmd+Shift+P | Desired command palette; detect platform/browser conflict and provide another binding/menu entry where needed. |
| F2 | Rename a supported selected object/document, only with correct edit authority. |
| Delete / Backspace where appropriate | Existing delete operation with normal confirmation/undo and permission policy; never intercept text deletion. |
| Escape | Cancel active gesture, or close topmost dialog/menu according to focus priority; never commit as a side effect. |
| Right click / keyboard context menu | Contextual commands for the selected object or viewport; keep keyboard alternative. |
| Double click | Open resource or enter supported group/sub-object context; no unexpected mutation. |
| Drag and drop | Catalogue insertion, supported hierarchy organisation or stock assignment with preview, valid target and non-drag alternative. |
| Wheel / trackpad | Viewport zoom/navigation when the viewport owns the gesture; preserve ordinary scrolling in inspectors and OS/browser zoom accessibility. |

Respect IME composition, text inputs, native editing, dialogs, menu focus and browser/OS-reserved shortcuts. Prevent browser defaults only for handled, permissible commands in the correct context. Do not hijack browser refresh, close or accessibility shortcuts. Show bindings in menus/tooltips, allow remapping later where needed and avoid requiring users to memorise shortcuts. Toolbar controls remain usable without keyboard. Use pointer capture and explicit cancel as specified in §5.3; route focus to the appropriate viewport or panel after a tool finishes.

### 3.8 Installed desktop experience: PWA first, native wrapper only if justified

**Decision:** browser deployment remains the primary distribution. Offer an installable Progressive Web App (PWA) as the initial desktop packaging; do not require Electron or Tauri for a native-feeling UI. The ordinary browser, installed PWA and local/hosted deployment must share the same React application, routing and domain logic. The desktop shell must work fully without installation or service-worker support.

PWA implementation is a scoped work package, not an offline-sync project:

- Add a web app manifest, appropriate icons, application name, `display: standalone`, stable application identity/start URL and correct scope/base path for root and `/preview/` static deployments. Verify actual install/open behavior in supported Windows Chromium browsers (Edge/Chrome), provide normal browser fallback; do not promise OS features in all browsers. Installation is always optional. Optional Window Controls Overlay enhancement only after capability detection; never depend on it for accessible menus or avoid native title-bar controls.
- Validate secure-context hosting, static paths, auth redirects, deep links, sign-out and launch/reload in standalone mode. Do not add a blanket service-worker fetch cache for authenticated API, private assets, export responses or mutable data. If a service worker is needed for installability or static shell caching, document its versioned cache allowlist and update policy; do not extend current local persistence into hosted offline editing. Test upgrade with a dirty session and avoid automatic reload/data loss; no forced skip-waiting activation that mixes incompatible bundles.
- Keep existing `ApiTransport`, capability flags, local IndexedDB and import/export/backup semantics. Installed mode is not a new account, workspace or source of truth. Verify same-origin persistence behavior and disclose browser-managed storage limits. Do not infer native filesystem access or unlimited storage from installability.
- Optional future Tauri wrapper (Rust) only for a documented need such as native filesystem workflows, hardware/DMX communication, printing or external CAD integration. If considered, use the same frontend and typed platform adapter with least-privilege native capabilities; no separate native UI or persistence model by default. Electron is not selected because native packaging is not required for this decision; revisit only if a measured compatibility/integration need justifies it. Neither wrapper is a dependency or release gate for the current redesign.

## 4. Decisions: implementation technology

Retain TypeScript, React, Vite, existing SVG plan, Three.js / React Three Fiber / Drei, Fastify, PostgreSQL, Drizzle, Zod, Node tests and Playwright. Baseline `package.json`: Node `>=24 <25`, React `19.3.1`, Vite `8.3.5`, TypeScript `7.0.2`, three `0.187.0`, R3F `9.8.2`. Exact baseline versions come from the archive, not current upstream recommendations.

| Concern | Preferred candidate | Decision / adoption gate |
| --- | --- | --- |
| UI primitives | [shadcn/ui](https://ui.shadcn.com/) with [Base UI](https://base-ui.com/) | Own generated component source, choose one primitive family, verify keyboard/focus/portal behavior and licence. Avoid mixing Base UI and Radix equivalents by default. |
| Styling | CSS design tokens, variables, Tailwind CSS | Scope new UI; test preflight/reset effects on legacy CSS/SVG and document styles. Use tokens for semantic state, typography, spacing, light/dark and branding separation. CSS modules/plain CSS remain appropriate for canvas layout. |
| Docking | [Dockview](https://dockview.dev/) | Desktop pilot only. Must demonstrate stable canvas lifetime, resizing, focus, pending inputs and layout restoration; fixed CSS grid/resizable split fallback if it fails. |
| Routing | [TanStack Router](https://tanstack.com/router) | Type-safe route candidate; adopt only with existing hash/auth/static hosting and guard parity. Extending existing router is acceptable if lower risk. |
| Remote resource state | [TanStack Query](https://tanstack.com/query) | Cache catalog/list/detail resource reads over `ApiTransport`; not active document ownership or generic autosave. Adopt incrementally. |
| Document session state | [Zustand](https://zustand.docs.pmnd.rs/) vanilla scoped stores | Per editable document session, not one global mutable store. Pure operations remain outside React. |
| Tool lifecycle | [XState](https://stately.ai/docs) stable v5 candidate | One pilot tool before generalising. Hierarchical state machine, explicit guards/cancellation; plain typed reducer acceptable if XState adds disproportionate complexity. |
| History | Existing shared history and designer history | Reuse semantics; one committed transaction = one undo step. Do not add a competing middleware history. |
| UI development | [Storybook](https://storybook.js.org/) | Isolated domain components and interaction stories; verify Vite/TS/React compatibility or use existing harness as interim alternative. |
| Icons / tables / search / collections | Lucide; TanStack Table/Virtual; Fuse.js; React Aria | Optional, feature-driven. Choose only where native primitives are insufficient; no second primitive system for all UI. |
| Rendering | Existing owned WebGL 2 renderer | No external CAD editor, default WebGPU switch, renderer rewrite or mandatory Rust/WASM. |
| Desktop distribution | Web app manifest / installable PWA | Same build and domain logic; validate manifest, scope, authentication, deployment paths and safe update behavior. Service worker only with explicit caching policy; no Electron/Tauri dependency. |

Dependency adoption is not a version-upgrade project. Before adding a package, inspect supported versions and peer dependencies, run install/build/typecheck and both hosted/local builds, review licence/transitive dependencies and lockfile, measure bundle delta, document the choice and maintain a rollback. Use supported stable releases, not prereleases by default. No blanket `--force` / `--legacy-peer-deps`; no unrelated framework upgrades. This ADR does not certify that the preferred libraries work with the baseline versions. See official project docs for current compatibility.

### 4.1 Domain-specific design system

Own reusable `MeasurementInput`, `AngleInput`, `TransformInspector`, `ComponentCard`, `ComponentPalette`, `ObjectTree`, `PropertyField`, `CommandPalette`, `DockPanel`, `IssueList`, `SaveStatus`, `DocumentScopeHeader`, `DataTable` and accessible dialogs. Separate presentation from domain operations. Numeric fields must support existing mm/degree conventions, German decimal parsing, valid ranges and precise round trips. Model and API units stay unchanged. Display formatting does not mutate numeric values. Include density tokens (`compact`, `comfortable`, `touch`), `ApplicationMenu`, `DocumentTabs`, `WorkbenchSwitcher`, `ToolRail`, `ViewportHost`, `StatusBar` and `LayoutPresetSelector`. Use stable panel IDs and accessible controls for resizing, collapsing and restoring. Use accessible names for icons and statuses; color is never the sole indicator. Distinguish site branding from user theme and from domain surface finishes.

## 5. Shared application runtime

### 5.1 Boundaries and module structure

Illustrative target (adapt paths to repository conventions, avoid mass moves in early slices):

```text
src/client/
  application/        shell, navigation, production context, session registry
  workbench/          document sessions, command registry, tool controller,
                      selection, transactions, inspector and panel contracts,
                      issues, viewport adapters, keyboard routing
  features/           productions, scenery, technical, lighting, inventory,
                      touring, part-designer, venue-designer, documents, crew
  ui/                 design system / reusable presentation
  stage/              existing owned rendering pipeline
  local/              existing browser-local transport and capabilities
  api.ts / partsApi.ts existing persistence seam
src/shared/           existing domain model, validation, geometry, history
```

Initially expose a dev-only opt-in experimental frontend (e.g. `#/next/...` or a build flag; decide after hash-route spike). Use the same backend/local adapter and real seeded data. Prefer extracting vertical slices from existing modules, not duplicating them into two diverging implementations. Avoid a new shared “framework” package until the runtime proves reusable in a second editor. Pure code belongs in `src/shared` only when genuinely transport/render independent and shared by appropriate consumers; do not move browser-specific state machines into server contracts merely for symmetry.

### 5.2 State ownership

| State | Single owner / lifetime |
| --- | --- |
| Auth, workspace, capabilities | Existing application/auth/transport context |
| Current production/document route | Router; selection of a route resolves a session |
| Persisted resource lists and immutable revision reads | API/cache, scoped by workspace and IDs/revisions |
| Editable committed document, pending input registration, dirty state | One document session keyed by workspace + document kind + ID (and revision for immutable views) |
| Undo/redo | Existing history within that session; not both Zustand and an independent copy |
| Active tool and gesture phase | Tool controller/state machine bound to session |
| Draft gesture preview, pointer, raycast, snap guides | Transient tool/viewport runtime; only necessary subscribers render |
| Selection | Session selection model with typed object/sub-object references; views subscribe |
| Camera, zoom, pan | Per viewport; synchronize only intentionally |
| Dock panel arrangement and user display preferences | UI layout/prefs, versioned and workspace/user scoped where applicable |
| Leases, permissions and acknowledged revisions | Existing mechanisms/server authoritative; session projects status |

Views read a single authoritative editable snapshot plus a transient preview projection, as today (`preview ?? state.present`). Do not keep a second editable copy in Query, React forms, tool machine or renderer. Immutable catalog revisions can be cached by reference; mutable resource query invalidation must never rebase an active dirty document silently. Query keys include workspace/identity and resource ID; invalidate on workspace/logout, and on actual mutations. Do not retry non-idempotent writes blindly. No cross-workspace cache leakage.

Begin with one active editable stage session and a read-only comparison view; simultaneous editable documents are a later capability after isolated history, lease, autosave and close behavior pass. A second viewport on the same document is not a second editing session. Unmounting a panel does not close its document. Session close explicitly handles dirty buffers, autosave in flight, leases and disposal. One writable owner per document in a browser runtime; existing server policies remain authoritative.

### 5.3 Commands, transactions and interaction state

Distinguish a UI command descriptor (label, icon, shortcut, visibility, availability reason) from a typed domain operation. Menus, buttons, keyboard shortcuts, context menus, touch and a future automation adapter dispatch the same operation. Visibility is not authorization. Validate arguments and permissions at dispatch and on the server for persisted writes; use existing Zod contracts and domain operations. Do not make UI commands a new public API or introduce network round trips per pointer movement.

Illustrative interfaces, not existing symbols or exact schema:

```ts
type DocumentKey = { workspaceId: string; kind: 'stageLayout' | 'venue' | 'part'; id: string };
type StageOperation =
  | { type: 'part.move'; ids: string[]; deltaMm: { x: number; y: number; z: number } }
  | { type: 'part.rotate'; ids: string[]; angleDeg: number }
  | { type: 'part.assignStock'; objectId: string; stockItemId: string };
// Adapt coordinates, pivots, supporting surfaces and units to existing domain helpers.
// This union is illustrative; do not replace existing Layout or API types with it.
interface CommandDescriptor {
  id: string;
  label: string;
  isVisible(ctx: CommandContext): boolean;
  availability(ctx: CommandContext): { allowed: boolean; reason?: string };
  invoke(ctx: CommandContext): void | Promise<void>;
}
```

Dispatch resolves the current session and scope, checks expected state/permission/lease, validates operation, calls existing pure domain edit(s), checks the result, records one transaction in existing history, updates subscribers and schedules save if the document uses autosave. An invalid edit or cancelled gesture leaves the committed document and undo history unchanged. Warnings that are advisory must not automatically become hard constraints. Groups, joint relationships, support surfaces, formula/geometry semantics, IDs and revision refs remain governed by the existing domain code. No-op transactions should not create history entries or save requests. Commands that publish venues, Bauteile or issue PDFs are separate durable operations, not ordinary undoable layout edits.

Explicit state machine example (component placement): `idle → chosen → previewing → committing → idle / repeat`. Pointer movement and snap/rotation update only preview; click/Enter attempts a transaction; Escape, pointer cancellation, lost capture, invalidation of the target/session or revoked lease clear preview and release capture. Rejected commits return a clear explanation without changing committed state. Opening a dialog or switching workbench has a defined cancel/resolve policy. Use a single arbiter for mutually exclusive active tools, with explicit exceptions for navigation gestures. Canvas event handlers translate input into semantic events; state machines never manipulate React component internals or make domain writes directly outside dispatch. Keep high-rate pointer math in viewport/runtime if feeding every move through XState causes excessive allocation; the machine controls lifecycle.

Pilot placement; then extend to move/rotate, marquee, supported resize/push-pull, dimensions, cable routes, connecting and fixture aiming. Reuse `src/shared/editing.ts`, `history.ts`, `selection.ts`, `snapping.ts`, `transforms.ts`, `plannerTransforms.ts`, `pushPull.ts`, geometry and designer modules where applicable. Do not replace proven geometric algorithms solely to match a new tool abstraction.

### 5.4 Save, drafts and edit authority

Preserve `Autosave` serialized writes, revisions and `SaveConflict` handling, existing recovery, pending inspector forms, `dirtyRouteChange`, document draft/proof and lease behavior. A visible field with pending input must not coexist with an unqualified “Gespeichert” indicator. Choose one field policy: valid simple numeric/text edits commit at a defined boundary (Enter/blur when appropriate); compound edits have explicit Übernehmen/Abbrechen. Invalid values do not commit; pending values are guarded against navigation, selection/panel changes, export and close. Avoid committing on every keystroke or silently dropping invalid drafts. Cancellation and undo are distinct.

For Bühnenbild autosave, queue committed snapshots only; ensure later edits survive an earlier in-flight save. Separate saved revision, current committed draft, unsaved buffer and in-flight status. Display pending/saving/saved/failed/conflict and retry/recovery paths. Respect revision/lease conflicts (409/423) and permission loss; never auto-overwrite remote changes or silently reacquire write authority. A read-only mode must still permit selection, view and permitted export actions. Venue/part publication and frozen construction revisions use their existing explicit save/publish semantics; opening a view must not mutate/publish the document.

### 5.5 Rendering and performance

Keep the owned Three.js canvas (ADR 0010), SVG plan, `geometryCache`, renderer/material seam, placement meshes and asset/finish logic. Keep renderer state a projection; no geometry domain state in scene graph. Preserve linked selection and preview/committed transformations in 2D and 3D.

Docking spike must test actual `StageCanvas`: resize, tab switch, panel hide/show, split, drag/dock, focus/maximise/restore, responsive collapse and route/workbench switches. Use measured client-area changes (e.g. ResizeObserver with appropriate scheduling) for SVG/Three.js viewport sizing; do not derive camera size from the whole window when a panel is docked. Handle zero-size hidden panels without corrupting camera aspect or fit. Device-pixel ratio, stage fit and zoom must remain correct when panels move or the window resizes. Prefer persistent keyed viewport hosts where needed; do not let routine layout transitions destroy and recreate WebGL contexts, selections or pending fields. Dispose resources on intentional close and handle resize/DPR/context loss. Popouts/second-monitor lighting are optional advanced work, gated on portal/window, focus, lease and context lifecycle tests. Fall back to static split panels rather than accepting fragile lifecycle.

Introduce asynchronous thumbnail generation only after rendering and catalogue basics work. Derive previews from authoritative geometry; cache by workspace, part/revision, Variante, relevant finish/asset revisions and preview renderer version; limit render concurrency and reclaim resources. Use fallback text/icon if thumbnail unavailable; never expose private asset URLs across workspaces. Avoid new WebGL context per catalogue card. OffscreenCanvas/worker generation is a measured candidate, not required. Move expensive geometry/validation to workers only with profiling evidence; tag async results by document version and discard stale results. WASM/Rust/WebGPU are separate decisions when measured bottlenecks justify them (existing geometry work under ADR 0014 is unaffected).

## 6. Existing ADRs and invariants

This ADR changes presentation and frontend orchestration, not the following decisions:

| ADR | Invariant to preserve |
| --- | --- |
| [0001](0001-explicit-venue-adaptations.md) | Venue adaptations independent; explicit transfer only. |
| [0002](0002-typescript-postgresql-backend.md), [0003](0003-keep-owned-layout-editor.md) | Existing backend and owned layout model remain authoritative. |
| [0005](0005-bestand-workspace.md), [0006](0006-physical-panel-finishes.md) | Group-owned Bestand; distinguish planned and actual finishes, physical pieces and counts. |
| [0007](0007-stage-layout-and-light-looks.md) | Venue owns hang plan and default focus; Bühnenbild owns looks; live board session-only. No console/playback. Clearly label venue edits, save scope and permission. |
| [0008](0008-browser-local-adapter.md) | Same shared UI/transport seam; IndexedDB and disk backups; separate static host; no hosted sync/import path. |
| [0009](0009-parametric-parts-one-object-model.md), [0012](0012-designer-direct-modelling.md) | One-object placement, immutable revisions, model-first UX, as amended by later geometry ADRs. |
| [0010](0010-owned-stage-canvas.md) | Owned Three.js/WebGL renderer; do not reintroduce Pascal. |
| [0011](0011-face-openings-sketcher.md), [0014](0014-direct-geometry-for-bauteile.md) | Follow latest direct geometry decision, not superseded opening/formula storage assumptions. Stable authored face/connector identities, placement representations, explicit revision update. |
| [0013](0013-requisiten-mesh-assets.md) | Existing mesh asset and placement semantics remain. |
| [0015](0015-podeste-geometry-cutover.md) | Geometry-backed catalog Varianten and module tiling; no free-mm legacy path or silent bypass of supported sizes. |

Use `CONTEXT.md` as vocabulary authority and later ADRs when an older implementation decision is superseded. No schema migration, data deletion, new ownership model, or reinterpretation of geometry/stock/lighting may be slipped into a UI change. New domain operations or data require an explicit design review and compatibility plan.

Hosted and local capabilities come from `src/client/local/mode.ts`: local mode renders and downloads PDFs in the browser, including document studio proofs. Issued document revisions, generic uploads, identity, members and branding administration require hosted mode; Poly Haven and supported GLB import have their existing special paths. Respect capability flags, local blob store, disk snapshot and workspace isolation. Do not make `fetch` calls from new components that bypass `ApiTransport`, and do not render hosted-only functions as functional in local mode. Preserve branding, authentication, user roles, server validation and lease enforcement.

## 7. Implementation plan for coding agents

Deliver in small reviewable vertical slices. Each phase starts from current `dev` and checks actual implementation against this snapshot; update the plan where the branch has moved. The experimental UI is not a permanent fork. Maintain a parity ledger and switch entry points only after their replacements pass acceptance. Keep existing application routes and tests functional until cutover. No whole-tree restructuring before a working slice.

| Phase / work package | Required output | Exit gate / dependency |
| --- | --- | --- |
| P0 — Establish baseline | Inventory routes, commands, permission/capability states, current user workflows and tests. Capture real screenshots, screen-space metrics (§8.4) and performance, map existing save/lease scopes; record regressions separately. Read `CONTEXT.md`, all relevant ADRs, repo agent rules and CI. | Reproducible hosted/local build and tests (or documented pre-existing blockers); baseline and parity ledger committed. |
| P1 — UI system and shell prototype | Design tokens, accessible primitive spike, shared domain components, isolated stories; production context, compact desktop application shell, application menu, status bar, responsive/mobile shell, resizable docks, focus mode and default presets. Test candidate router and Dockview independently using actual canvas; prototype the PWA manifest and scope without adding unsafe caching. | Keyboard/focus tests, static hash route compatibility, canvas lifecycle and initial screen-space budgets (§8.4) on a real fixture; written dependency choices/fallbacks. No dependency bundle without validation. |
| P2 — Document session and first vertical slice | Extract existing history, selection, autosave and guards behind scoped runtime; typed command dispatch and placement machine; reuse actual catalogue, SVG/3D views, snap logic. | End-to-end slice in §7.1 passes on both transports; no new persistence contract or duplicate mutable state. |
| P3 — Production and resource navigation | Production overview/detail, current Bühnenbild/adaptation, creation/copy/template actions, consolidated Bestand entry points and part details. | Old deep links resolve; Back/Forward/reload and guarded close; production/stock permissions preserved. |
| P4 — Bühnenbild workbenches | Bühne, Technik, Licht, Bestand and Prüfung task presets; direct interaction, inspectors, visible issue list, visual catalogue, keyboard discoverability. Migrate one tool at a time. | Each migrated command passes old behavior contract, including cancel, undo and save; shared selection, warnings and lease behavior. |
| P5 — Other spatial editors | Migrate Bühnentechnik-Designer and Spielstätte to common shell, command/selection conventions and domain-specific adapters. | Direct topology edits, model-first options, venue/part publication, frozen refs and old tools retain parity. |
| P6 — Touring and documents | Adaptation comparison, production-context document studio, explicit version update, proof and issue/export flows. | Independent adaptations, pinned versions, frozen PDF and export contracts pass. Explicit transfer writes, if needed, are separately scoped. |
| P7 — Responsive crew workspace | Mobile review navigation, single viewport, stock and issued-document access, mobile editing sheet; test actual touch behavior. | Mobile review and agreed existing editing parity; capability-aware hosted/local behavior. |
| P7b — Desktop installation and polish | Complete PWA manifest/icons/scope and install guidance; validate standalone launch/auth, safe update behavior, compact/comfortable density, document tabs/presets and reset. Native wrappers and multi-monitor popouts are not required. | Browser and installed desktop share functionality, root and `/preview/` paths work, no data loss on update or unsupported installation; screen-space and keyboard gates pass. |
| P8 — Cutover and cleanup | Review parity ledger, user walkthroughs, rollout plan, default route switch, documentation/help updates. Remove old frontend slices only after replacement. | All mandatory tests, UX gates, build, rollback exercise; product-owner approval. |

P3 and further non-overlapping UI work may start after P1 contracts are agreed, but P2 is the architecture proof and must pass before bulk migration. P5–P7 are separable once shared runtime contracts are stable. Avoid parallel changes to `Editor.tsx`, `main.tsx`, shared state contracts or the dependency lockfile without coordinated ownership.

### 7.1 First vertical slice (highest-priority implementation)

Implement a real, minimal Bühnenbild editing workflow behind the experimental route, using existing seeded and hosted data:

1. Open a production and its existing venue adaptation from a stable URL.
2. Show name, venue/version, current permissions and document save state. Open the catalogue and choose an actual wall Variante/revision.
3. Preview its position; snap to another wall using existing compatible snapping/connector rules; rotate and place it. Confirm one transaction.
4. Select it in plan and Raumsicht, move it with a handle and enter an exact supported position/angle. Both views agree; inspector shows the same values.
5. Undo and redo; cancel another gesture with Escape. Check that cancelled gesture does not change document, history or save queue.
6. Switch workbench, show/hide inspector, resize or split views, enter/exit focus mode and restore a preset; selection and draft survive, and no unintended edit is committed. Verify WebGL canvas lifecycle and capture normal, split and focus screenshots with §8.4 metrics. Exercise menu, keyboard and context-menu dispatch against the same operation.
7. Save using existing transport/Autosave, reload the URL and confirm identical committed layout, revision, geometry and selection behavior where applicable.
8. Re-run as viewer and as an editor with lost lease or simulated revision conflict; writes are refused, pending work is retained/recoverable and no misleading saved state is shown.
9. Repeat in `VITE_LOCAL_MODE=1`; save and reload workspace disk snapshot following the existing local workflow. Confirm no hosted-only capabilities leak into local UI.

This is the minimum proof for the chosen technology. Mock-only demos do not satisfy the gate. If Dockview, TanStack Router, Zustand or XState fails its gate, record the result and use the simpler fallback; do not allow framework work to delay a working domain slice.

### 7.2 Agent operating contract

- Before implementation, inspect current source, read repository-specific agent instructions under `.cursor/rules/` and `.agents/skills/`, identify affected ADRs and list existing tests. Follow repo conventions rather than introducing a second process. Do not treat illustrative paths and pseudocode here as existing symbols.
- Work on scoped changes: each PR states work package, user workflow, state owner, domain invariants affected, tests run and any deviations from this ADR. Prefer incremental extraction, characterization tests, then behavior change.
- Establish contract tests before replacing a component. Reuse shared domain functions and schema types. Do not copy geometry functions into frontend components or introduce a parallel `Layout` representation.
- Use real fixture data, existing local seed and test workspace. Build components in isolation with representative empty, loaded, loading, read-only, error, conflict, archived, mixed-value and missing-geometry states.
- Do not silently downgrade accessibility, preserve focus restoration, keyboard behavior, dirty guards and capability gates. Use existing browser test IDs/accessible names where reasonable; change tests only to reflect deliberate contract changes, not to hide regressions.
- Limit dependencies to approved spike outputs. Document reason, fallback, exact resolved versions, licence and bundle impact. Avoid opportunistic package upgrades or unrelated formatting sweeps.
- Do not force-push, delete user data, run destructive migrations against real environments or commit credentials. No code change directly to production/main as part of this ADR.
- At handoff include screenshots for visible changes, a short reproducible workflow, test outputs, known issues, unresolved decisions and parity ledger update. Desktop shell changes also include before/after viewport/chrome metrics, actual browser client size/zoom and results of keyboard/focus and constrained-window tests. Agents may not satisfy the density gate by removing functionality, making labels unreadable or hiding important statuses. Never report a test as passed unless actually executed.

## 8. Acceptance and verification

### 8.1 Existing regression suite

Run applicable existing commands in Node 24, with the repo's required environment and disposable test database:

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run build:local
npm run test:integration
npm run test:e2e
# or npm run check:ci (unit + integration + browser)
```

Run targeted Playwright specs during development; full suite before cutover. Representative existing tests under `tests/browser/`: `workspace.spec.ts`, `plans-create.spec.ts`, `editor-workspace.spec.ts`, `editor-parity.spec.ts`, `editor-dock-contract.spec.ts`, `editor-dock.spec.ts`, `editor-menus.spec.ts`, `compact-editor.spec.ts`, `interactions.spec.ts`, `layout.spec.ts`, `plan-tools.spec.ts`, `stage-canvas.spec.ts`, `stage-view.spec.ts`, `designer-modelling.spec.ts`, `designer-mesh.spec.ts`, `designer-shell.spec.ts`, `venues-lighting.spec.ts`, `hang-lighting.spec.ts`, `bestand.spec.ts`, `stock-demand.spec.ts`, `wall-surfaces.spec.ts`, `ballast.spec.ts`, `leases.spec.ts`, `document-studio.spec.ts`, `exports.spec.ts`, `print-package.spec.ts`, `exchange.spec.ts`, `branding.spec.ts` and `requisiten.spec.ts`. Also cover feedback, account/invites and help through shell regression.

Unit coverage includes `tests/autosave.test.ts`, `workspaceRoutes.test.ts`, `layout-v2.test.ts`, `documentIntent.test.ts`, `local-snapshot.test.ts`, `local-parts.test.ts`, `local-mesh.test.ts`, `stage-geometry-cache.test.ts`, `parts-geometry*.test.ts` and existing domain test families. Add independent runtime/command/gesture tests and adapter contract tests, without requiring React or a GPU for pure operations.

Do not change existing assertions of feature behavior without explaining intentional differences. Tests that assert the old one-active-dock presentation can migrate to the new contract when it is implemented; domain and persistence assertions remain. Record skipped tests, environment blockers and pre-existing failures explicitly. An unexecuted test is not a pass.

### 8.2 Mandatory acceptance matrix

| ID | Scenario | Acceptance |
| --- | --- | --- |
| A01 | Production navigation | Direct production/adaptation link, old hash, reload, Back/Forward and permission denied resolve safely; no lost pending input. |
| A02 | Create, copy, adapt, template | Clear scope and labels, same domain validation; independent new designs; no automatic propagation. |
| A03 | Place, move, rotate, resize | Existing valid geometry operations, exact values, valid snap rules, one undo per gesture; no stale revision substitution. |
| A04 | Linked views and tree | All views show same selection and document; preview is consistent; deleted IDs are pruned. Camera state is per view. |
| A05 | Tool cancellation | Escape, pointer-cancel/lost capture, navigation, workbench switch and permission loss release gesture state; no hidden commit. |
| A06 | History | Undo/redo after tool/inspector/batch edits, no-op not recorded, new edit after undo follows existing history policy. |
| A07 | Form and save truth | Invalid/pending input, autosave in flight, failed/retried save, dirty exit and reload recovery are handled without misleading saved state. |
| A08 | Permissions and leases | Viewer cannot mutate via keyboard, command palette, hidden panel or direct API. Conflicts (409/423) and lost leases stop writes and preserve recoverable draft. |
| A09 | Revision ownership | Venue edits are explicitly published, adaptation stays pinned until update; Bauteil new revision leaves existing placements unchanged. |
| A10 | Geometry | Geometry-backed Varianten, Podeste tiling, stable connectors/faces, supported direct modelling, reference meshes and existing formula/option semantics pass. |
| A11 | Inventory and finish | Correct variant, stock fit, counts, ballast, actual versus planned finish, repeated use semantics, archive status and permissions. |
| A12 | Lighting | Venue hang/default focus, Bühnenbild looks and session board remain separate; no accidental look save or console behavior. |
| A13 | Issues | Known warnings match existing detectors, show in either view and locate affected objects; unresolved geometry remains visible in issue list. |
| A14 | Documents | Correct scope, template/proof/export flow, frozen revision unaffected by later geometry or venue edits; hosted PDF/package and exchange regression. |
| A15 | Responsive layout | Desktop split works; compact default one viewport, no horizontal page overflow, selection/primary actions/save state reachable; actual touch test. |
| A16 | Dock lifecycle | Resizes, hides, tab changes and dock moves do not lose input, duplicate canvases or repeatedly recreate contexts; intentional close cleans resources. |
| A17 | Browser-local mode | Static `/preview/` and root base path, no hosted-only operations; IndexedDB persistence, supported asset import, backup/reload and capability flags. |
| A18 | Accessibility | Full basic placement/inspection/undo/navigation achievable by keyboard without drag; modal focus/Escape/return, accessible names, no color-only warnings. |
| A19 | Isolation | Switch workspace/account; no data/cache/preferences leak. Two documents (if enabled) have separate history, selection, lease and save state. |
| A20 | Branding / feedback | Existing branding, feedback screenshot path, help, account and administration remain accessible where authorized. |
| A21 | Desktop screen-space efficiency | No root scroll or redundant page chrome; normal, split and focus layouts meet §8.4 proposed budgets on reference fixtures or an explicit product-owner-approved exception; no clipped tools/status. |
| A22 | Desktop menu and shortcuts | Menus, toolbar, keyboard and context menus dispatch the same permitted commands; text fields, IME, modals, browser shortcuts and read-only state behave correctly. |
| A23 | Presets and docking | Resize/collapse/maximise/restore/reset, keyboard panel access, persisted valid layouts and safe fallback for corrupt or off-screen layouts; no loss of pending fields or canvas state. |
| A24 | Document tabs | Opening same document reuses owner; guarded close/switch, correct dirty/readonly state, no duplicate lease; simultaneous writable tabs only if §5.2 gates pass. |
| A25 | PWA / desktop distribution | Manifest and icons resolve at deployment base paths; installed launch/deep link/auth/save/export tested on supported browser; normal browser fallback works; update cannot silently discard dirty work or expose cached private data. |
| A26 | Zoom and input adaptation | Desktop at 125%/150%/200% zoom and narrow/short windows retains reachable controls, readable text, truthful status and local scrolling; mobile shell preserves touch and existing edit parity. |
| A27 | Multi-monitor (conditional) | If enabled, popout follows owning session, closes/restores safely, handles blocked popups and DPI changes with no duplicate writable state, leaked context or stale data; otherwise mark explicitly deferred. |

### 8.3 Usability and performance evaluation

Capture before/after screenshots on the same fixtures, browsers and hardware at 1440×900, 1024×768 and 390×844; include constrained desktop and physical touch if available. Use a representative small and larger real-world set, geometry-backed Varianten, asset loading, lighting and known warnings. Start from existing `docs/measurements/stage-canvas-baseline.md` and harness, but remeasure current `dev`; older Pascal baselines are not the current comparison.

Proposed UX targets to validate with the product owner, not established requirements or measured results:

- A first-time theatre volunteer can open a production, choose a wall, place and rotate it, inspect it in 3D and save without coaching; no mandatory technical form before placement.
- A technician can move between scenery, lighting, stock and issues without returning to workspace overview or losing the selected adaptation. The most-used actions should be reachable in the visible UI or one obvious contextual menu.
- A crew member on a phone can find a labelled item, locate it and view the issued plan (if available) without entering desktop CAD mode.
- Measure task success, time, clicks/navigation changes, errors, requests for help and perceived confidence. Compare against baseline with at least several representative volunteers/technicians; report sample size and raw observations, do not claim statistical significance from a small study.
- Aim for responsive pointer feedback at 60 Hz on the agreed reference machine (16.7 ms frame budget at 60 Hz; a goal, not a hard universal promise). Measure p50/p95 input-to-visible-preview latency, frame times, long tasks and memory/context counts; no full-document history or save per pointer move. Compare same model/viewport/renderer/settings.
- Measure cold load, route transition, first usable canvas, bundle size and memory against baseline. Agree regression budgets after P0 measurement; until then explain material regressions before merge. Lazy-load CAD designer, document tools and optional libraries where this reduces startup cost without breaking routing.
- Include repeated panel/workbench switches and document open/close in profiling to catch retained geometry, listeners, timers, WebGL contexts and leases. Do not optimize speculatively at the cost of correctness.

### 8.4 Screen-space efficiency — quantitative desktop acceptance gate (revision 2)

P0 records the baseline; P1/P2 demonstrate a functional compact shell and P8 re-verifies against the latest legacy UI on the same fixtures. Product-owner feedback establishes screen-space efficiency as a requirement. The specific numbers below are proposed target budgets selected for implementation planning, to be ratified after baseline measurement; agents must not silently relax them. Do not misrepresent these as measured results.

Measure the actual **application client area**, in CSS pixels, excluding browser/OS decorations. Record browser, platform, `window.innerWidth/innerHeight`, zoom, DPR, theme, density, dataset, selected workbench and panels. Browser and installed PWA are comparable only at the same client size. Use Playwright `getBoundingClientRect()` and visibility/clipping checks, not guesses from CSS source or screenshot pixels alone. For headful standalone tests where automation is unavailable, record reproducible manual measurements.

Definitions:

- `A_client = clientWidth × clientHeight`.
- `A_view = union of visible drawable 2D SVG / 3D canvas rectangles clipped to the client and their panel bounds, minus opaque overlapping UI`. Hidden, zero-sized, off-screen or obstructed areas do not count. In split mode count each visible area once; do not count pane title bars, decorative padding, library previews or issue rows as drawing surface.
- `viewport_share = A_view / A_client`. Also record central width/height, individual view sizes, global chrome height (non-overlapping full-width persistent rows, including status), pane allocations, gutter/padding, transient overlays and root scroll range. A large blank canvas is not a successful viewport: verify correct fit/zoom, usable tools and readable content on the real fixture.

| CSS client size at 100% zoom | Normal editing, single primary viewport | Split (explicit user choice) | Focus mode |
| --- | --- | --- | --- |
| 1920 × 1080 | ≥65% drawable area | ≥62% combined, each pane usable | ≥85% drawable area |
| 1440 × 900 | ≥55% drawable area | ≥52% combined, each pane usable | ≥85% drawable area |
| 1280 × 800 | ≥50% drawable area, collapse secondary pane if needed | Optional if both panes usable | ≥82% drawable area |
| 1024 × 768 | ≥50% drawable area, single viewport default | Not required; use switcher if constrained | ≥80% drawable area |

Normal desktop preset: primary viewport, compact inspector, library/tree only if space allows, bottom issues collapsed, no modal. Use the same representative production, a selected wall, actual library data and known warnings for all comparisons. Global persistent chrome height target ≤112 CSS px in normal compact mode at reference sizes; focus mode target ≤64 CSS px. For explicit split on 1440/1920, aim for each drawable pane at least 320px wide and 240px high, with visible controls; choose horizontal/vertical orientation accordingly. At smaller sizes or increased zoom prioritise reachability and switch to single canvas instead of imposing an unusable split. Focus mode retains a visible restore action and essential authority/save state.

Record before/after share in percentage points and drawable pixel area, not just a relative percentage. The redesigned default must improve on the comparable legacy workflow where room for improvement exists; investigate if it does not. Do not compare legacy default against new focus mode alone or count hiding the inspector as a gain while the same workflow requires it. Use both same-task panel configuration and actual defaults, document differences. If a legacy layout already meets/exceeds a target, preserve or improve its efficiency rather than regress to the threshold. Establish an additional comparable task completion/click/time baseline (§8.3). No fake measurements. Product-owner approval is required for exceptions, with reason and compensating usability benefit.

Implementation deliverables: add a reproducible browser layout measurement helper and screenshot tests using actual application routes/fixtures in the existing Playwright suite; store machine-readable results and representative screenshots with the baseline report. Include normal, split, focus, library-open, inspector-open, warning-present, conflict, long German labels and narrow/short windows. Check root scrolling, overlap/occlusion, clipped commands, resizing and layout reset. Validate 125%/150%/200% browser zoom, text enlargement, keyboard-only access and physical touch separately; numerical area budgets are for 100% compact desktop, not excuses to fail accessibility. Test browser and supported installed standalone on Windows; record unavailable environments explicitly. Add stable test selectors for app chrome and actual drawable surfaces; do not hardcode snapshot percentages without measuring DOM geometry. Use tolerances only for rounding and document them.

## 9. Consequences, risks and rollback

The shared runtime gives StageHarbour consistent interaction, testability and future extensibility. It adds upfront extraction and coordination cost; a large dependency stack or over-generalised editor framework could produce the same complexity in a new place. Start with one tool and one document type and earn abstractions through a second use case.

| Risk | Mitigation / fallback |
| --- | --- |
| Docking remounts canvas or inspector | Persistent hosts, lifecycle instrumentation; fixed split layout fallback. |
| Router breaks hash/auth/demo paths | Compatibility layer and real static-host tests; extend current router if required. |
| Query cache overwrites dirty document | Separate resource reads from document sessions; explicit reload/rebase/conflict handling. |
| XState and Zustand duplicate ownership | One source per state category; machine only owns tool lifecycle, not document history. |
| UI migration weakens revision and lease rules | Existing transport, validation and tests remain authoritative; mandatory negative paths. |
| Legacy CSS clashes with new primitives | Scoped root/tokens/reset; verify portals and document/canvas styles. |
| New dependencies incompatible with Vite/TS/React | Spike, pin compatible versions; smaller alternatives instead of unrelated framework upgrades. |
| Two frontends diverge | Short-lived experimental entry, shared operations, parity ledger, replace vertical slices. |
| Users lose features behind workbenches | Explicit command discoverability, preset layouts, help and real task tests. |
| Mobile review becomes mobile regression | Preserve existing edit paths until parity agreed; separate new crew features from migration. |
| Geometry model evolves during migration | Rebase on latest accepted geometry ADRs and characterize behavior; no competing model. |
| Dense desktop becomes illegible or hides commands | Compact/comfortable presets, focus mode, visible primary tools, accessibility/zoom tests and owner-reviewed screen-space budgets. |
| Native-feeling chrome conflicts with browser shortcuts/OS title bars | Contextual key routing, reserved-shortcut fallbacks, ordinary browser/PWA parity; no fake window controls. |
| Dock layout becomes unusable after resize/version change | Versioned layout preferences, responsive preset, reset/recovery and no document state in layout. |
| PWA caching breaks auth, update or privacy | Static-only allowlist if caching needed, no hosted offline mutations, dirty-session-safe update, normal-browser fallback; isolate manifest/build scope. |

Rollout behind dev/experimental route or flag, using same data and contracts. Switch production default only after acceptance. Keep a documented route/flag rollback until the new shell has been exercised; do not rely on destructive schema migrations to reverse UI. Remove old code only once its behavior and data paths are covered and rollback strategy is approved. Any future schema change requires its own migration/backup and rollback decision.

## 10. Deferred decisions / explicit boundaries

- Final visual design, terminology for workbench labels and exact desktop preset layout require prototype/crew feedback. The full-window desktop application shell and measurable screen-space improvements are explicit decisions, not deferred styling. The earlier clickable HTML concept is an illustrative design direction, not production code, a pixel-exact specification or evidence of live app usability.
- Exact dependency versions, router adoption, Dockview viability and XState choice require P1/P2 spikes. The preferred stack is not a blanket mandate.
- Simultaneous writable documents, independent floating windows and multi-monitor popouts are conditional extensions, not required for initial migration. PWA-first desktop installation is in scope (P7b); native Tauri/Electron packaging, advanced Window Controls Overlay and hardware integrations require separate justification.
- Automated change transfer, new crew checklist entities, QR lookup, persistent issue approval and agent/MCP access need separately reviewed semantics. A future MCP adapter may call typed domain operations under server authorization and validation; it must not expose arbitrary UI execution or bypass permissions.
- No default WebGPU switch, renderer or geometry kernel replacement, additional offline/sync model, new export architecture or console playback under this ADR.

**Definition of done:** A production-centred, capability-aware UI that delivers all existing essential workflows with a shared command-driven runtime, stable spatial editing and truthful persistence. On PC it behaves as a compact full-window application with keyboard/menu interaction, flexible docking, focus mode and measured viewport efficiency; supported users can install it as a PWA without a separate frontend. On mobile it presents a purpose-built touch workflow. The migration is complete only when the old UI can be retired without losing functionality, data, revision semantics or deployment support, and the agreed usability goals are evidenced by actual theatre-user walkthroughs.

---

**First action for implementation agents:** execute P0, create the parity ledger and dependency-spike plan, then implement the P1/P2 vertical slice. Do not start a full frontend rewrite before demonstrating the first real workflow end-to-end.
