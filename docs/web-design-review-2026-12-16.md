# StageHarbour web design review

On 16 December 2026, the [Web Design Reviewer](https://open-design.ai/de/skills/web-design-reviewer/) workflow identified **10 issues** in the React and TypeScript workspace. All 10 were fixed in the components and CSS. The largest change for phone users is that production planning and the scene editor now keep their controls within reach.

## Phone and desktop follow-up

For a phone, the priority is reading the plan, checking a part and finding the next task. Opening a production with a coarse pointer on a phone takes the user to crew review in portrait and short landscape layouts. Direct editor links still support editing.

| Screen | Result | Screenshots |
| --- | --- | --- |
| Scene, 412 × 860 | The properties panel covered 60% of the drawing. It now starts closed at widths up to 1100 px. The desktop preference is independent. The drawing receives 94% of sampled hits. | [Before](web-design-review-2026-12-16/scene412-before.png) · [After](web-design-review-2026-12-16/scene412-after.png) |
| Venue, 412 × 860 | The panel covered 70% of the drawing. The venue sizing rule also gave zoom icons the height of a drawing. Scoping that rule to the drawing itself restored the buttons. The drawing receives 92.5% of sampled hits. | [Before](web-design-review-2026-12-16/venue412-before.png) · [With only the panel closed](web-design-review-2026-12-16/venue412-zoom-before.png) · [After](web-design-review-2026-12-16/venue412-after.png) |
| Crew review | The whole plan is visible on first load in both orientations. Venue dimensions and zoom appear as readable text below it. Use Inventory to find a labelled part and show it on the plan. | [Portrait before](web-design-review-2026-12-16/crew412-before.png) · [After](web-design-review-2026-12-16/crew412-after.png) · [Landscape before](web-design-review-2026-12-16/crew860-before.png) · [After](web-design-review-2026-12-16/crew860-after.png) |
| Management, 412 × 860 | Collapsing the workspace menu and keeping each navigation row on one line moved the dashboard from 875 to 369 px below the top. All five counts and the first task on the task list now fit on their respective screens. | [Overview before](web-design-review-2026-12-16/overview412-before.png) · [After](web-design-review-2026-12-16/overview412-after.png) · [Tasks before](web-design-review-2026-12-16/tasks412-before.png) · [After](web-design-review-2026-12-16/tasks412-after.png) |
| Management, 1280 × 860 | Both navigation levels fit in one row each in the German demo. The first figures start at 307 px, previously 401 px. | [Before](web-design-review-2026-12-16/overview1280-before.png) · [After](web-design-review-2026-12-16/overview1280-after.png) |

### Editing without a keyboard

The original 412 px scene screenshot showed a Ctrl+Z prompt and two small arrow icons. The [scene](web-design-review-2026-12-16/scene412-after.png), [venue](web-design-review-2026-12-16/venue412-after.png), [parts designer](web-design-review-2026-12-16/designer412-after.png) and [document studio](web-design-review-2026-12-16/studio412-after.png) now share labeled Undo and Redo buttons in the header. Each target is at least 44 × 44 CSS pixels on small screens or devices with a coarse primary pointer. An action stays dimmed until that document has a change to undo or redo. [See Undo after a wall placement](web-design-review-2026-12-16/scene412-undo.png).

During [wall placement](web-design-review-2026-12-16/scene412-place.png), tap Rotate 15° or Cancel at the bottom. For cables and keep-clear zones, Finish appears once enough points have been placed. Cable settings are available through Details with the cable selected. The parts designer provides Apply for typed measurements. The command palette and Actions menu omit keyboard shortcut badges in touch mode. Desktop keyboard commands remain available.

Playwright verified placement, cancellation, undo and redo with taps, and checked that a cable and a keep-clear zone each take one tap to undo. The tests also check the labels and target sizes in all four editor headers. These controls cover editors that already have a document history. Management forms retain their existing Save and Cancel actions.

### Mouse and touch conventions

| Surface | Movement and selection | Zoom |
| --- | --- | --- |
| Scene and venue plans | Drag an object to edit it. Middle drag or scroll pans. In selection mode, two fingers pan together. Drawing and placement tools retain their own input. | Pinch, Ctrl/Cmd+scroll or the zoom buttons. Fit restores the plan. |
| Crew plan | Tap to inspect. At fit, vertical scrolling moves the page. Once zoomed in, one finger, middle drag or scrolling pans the plan. | Pinch, Ctrl/Cmd+scroll or the buttons. Fit resets the view. |
| 3D editors | Primary drag is reserved for editing. Middle drag orbits, right drag pans. In a standalone part preview, primary drag orbits. | Use the wheel for camera zoom. |
| Venue underlay and document sheets | Underlay calibration distinguishes dragging the image from measuring it. Document sheets use direct drag and resize handles. | These tools keep their own controls. |
| Management, planning and schedule | Normal page scrolling and explicit actions. On phones, swipe the section rows horizontally. The selected section is brought into view on deep links. | Browser text and page controls apply. |

The management screens now work better for quick checks. Two levels of horizontally scrolling links still make offscreen destinations hard to discover. For a stronger assessment, observe crew members finding a late task, checking a shift and locating a part using real production data and larger system fonts. Small drawing annotations still need zoom.

### Follow-up verification

Chromium sampled a 20 × 20 grid across each drawing using hit testing. The percentages describe unobstructed drawing area, not text legibility. The checks used 375, 412, 860 and 1280 px widths. All nine management sections fit the workspace at 375, 412, 768 and 1280 px. The phone tests used emulated touch input. The mouse and touch review combines code inspection with browser tests of the core plan workflows. It does not certify every gesture on every physical device.

Both builds, 109 unit test files, 34 local browser tests and 21 targeted hosted browser tests passed. Focused reruns verified pinch, a 30 px middle drag, fit, rotation, menu access and desktop dock restoration. The 26 German accessibility scans were repeated after the changes with no reported violations under the selected rules.

## Initial review findings

| Priority | Finding | Fix and evidence |
| --- | --- | --- |
| P1 | At 375 px, production planning needed 824 px. At 768 px, it needed 1,059 px. The summary cut off costs and controls. | [Planning CSS](../src/client/productionPlanning/productionPlanning.css) lets the grid shrink, wraps all five tabs and keeps the summary in the normal flow on small screens. [Before](web-design-review-2026-12-16/summary-before.png) · [After](web-design-review-2026-12-16/summary-after.png) · [Tablet](web-design-review-2026-12-16/summary-tablet.png) |
| P1 | The 375 px scene editor clipped its 532 px header and 447 px status bar. Language, commands and help were partly or fully offscreen. | [Workbench CSS](../src/client/workbench/workbench.css) gives menus their own row on phones, positions the open menu below the header and wraps the status controls. [Before](web-design-review-2026-12-16/editor-before.png) · [After](web-design-review-2026-12-16/editor-after.png) |
| P1 | Opening Material requirements widened the 375 px workspace to 528 px. | [Workspace CSS](../src/client/workbench/presentation.css) keeps horizontal scrolling inside the disclosure. The [regression test](../tests/browser/workbench-v3.spec.ts) checks workspace width with the stock table visible. |
| P1 | The schedule JSON import used a hidden file input that keyboard users could not reach. | [Schedule page](../src/client/schedule/SchedulePage.tsx) keeps the native picker in the tab order. [Schedule CSS](../src/client/schedule/schedule.css) shows focus on its visible label and aligns both checkboxes with their labels. |
| P2 | Calendar dates outside the current month had 2.25∶1 contrast. An absence label had 3.4∶1. | [Schedule CSS](../src/client/schedule/schedule.css) gives dates and absences dark text and uses the member color on the edge. [Before](web-design-review-2026-12-16/calendar-before.png) · [After](web-design-review-2026-12-16/calendar-after.png) |
| P2 | Muted text and headings in Productions, Inventory, Help and Administration fell below 4.5∶1. Fading excluded bookings also faded the labels. | [Workspace CSS](../src/client/workbench/presentation.css) uses the existing muted text color. [Planning CSS](../src/client/productionPlanning/productionPlanning.css) keeps the dashed border and status badge at full opacity. |
| P2 | Mobile navigation split the last letter of Bühnentechnik onto a new line. A more specific rule overrode the sidebar focus color. | [Workspace CSS](../src/client/workbench/presentation.css) fits the column count to the available space and restores the light focus outline. [Before](web-design-review-2026-12-16/focus-before.png) · [After](web-design-review-2026-12-16/focus-after.png) |
| P2 | Some accessible names omitted the words displayed on the control. | [Scene cards](../src/client/editor/Plans.tsx), [venue cards](../src/client/editor/Venues.tsx), [tools](../src/client/editor/Editor.tsx) and [dock controls](../src/client/editor/EditorDock.tsx) now include visible labels in their names. Placement controls retain the specific part and variant. |
| P2 | Five named SVG layers lacked roles that support their accessible names. | The [platform](../src/client/editor/PlatformLayer.tsx), [overhead](../src/client/editor/VenueOverhead.tsx) and [keep-clear](../src/client/editor/KeepClearZones.tsx) layers now use group roles. |
| P2 | Supplemental figures in definition lists were outside their descriptions. | [Planning workspace](../src/client/productionPlanning/PlanningWorkspace.tsx) and [overview](../src/client/productionPlanning/PlanOverview.tsx) keep each explanation with its value inside the corresponding definition. |

## Verification

Playwright ran against the seeded browser demo at `http://127.0.0.1:5187/` in Chromium. The visual review covered widths of 375, 768, 1280 and 1920 px. It included Productions, My tasks, Schedule, Venues, Inventory, Theaterkasse, Help, Administration, a production, planning, production tasks, the scene editor and the designer library. Checks included expanded materials, all planning tabs, keyboard focus and the open File menu.

At 375 and 1280 px, axe-core reported 96 contrast findings, 19 label mismatches, 10 invalid ARIA attributes and four definition-list findings across the initial 26 German scans. Counts include repeated elements across widths and pages. The repeat scans returned zero violations for the selected WCAG 2.0 and 2.1 A/AA rules. Ten additional scans covered the English interface for Productions, Schedule, Venues, Planning and the editor.

TypeScript, both web builds, 109 unit test files, 27 browser-local tests and 30 targeted hosted browser tests passed. The new narrow-workspace test checks 375 and 768 px. The hosted editor tests also cover both sides of the 760 px breakpoint.

## Remaining checks

The review used emulated viewports and synthetic workspace data. Test compact editor controls with a physical touchscreen and a screen reader before treating the findings as an accessibility assessment for all workflows. Calendar cells still abbreviate long events, with full titles in the timeline. Some English editor views still contain German tool names and hints. A translation pass should distinguish interface text from names supplied by the theatre group.
