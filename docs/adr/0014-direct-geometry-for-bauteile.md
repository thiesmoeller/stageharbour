---
status: accepted
---

# Author Bauteile by editing geometry directly

> Day-1 Podeste cutover (geometry-backed catalog Varianten, drop free Altbestand): [ADR 0015](0015-podeste-geometry-cutover.md).

The Bühnentechnik-Designer should let a theatre technician draw, shape and save a reusable Bauteil in one 3D workspace. The current Designer offers direct manipulation through handles that change fields on boxes, beams and sheets. That works for known body types. Creating a new shape from scratch needs tools that can operate on the faces, edges and vertices the user just created. Editable geometry becomes the source of each Bauteil revision, and a lightweight representation of that revision is generated for placement in a Bühnenbild.

## The authoring workflow

The intended first session is to draw a shape, pull it into a piece, cut an opening, adjust the result, and place it in a Bühnenbild. A name and usable geometry are enough to save. Start with a neutral finish and an insertion point at the bottom centre of the part. The author can set a different finish, insertion point or front when the piece calls for it. Teach the tools through visible snaps, highlighted targets, drag previews and short tool prompts. Keep formulas, material quantities and connection setup out of this sequence.

| Action | What the technician sees |
| --- | --- |
| Draw | Draw lines, rectangles, polygons, circles and arcs on a work plane or an existing planar face. A closed planar outline forms a face. A line across a face can split it into individually selectable faces. |
| Push/Pull | Pull a loose face into a body. Push or pull a region on a body to extend it or to form a recess, notch or through-opening. Snap to the opposite face to cut through, or type a depth. The result is immediately available for further edits. |
| Move and Rotate | Move or rotate a body, group, face or edge. Move a vertex to reshape the connected edges and faces. Rotation uses a visible pivot and axis. Selecting a whole body moves it as a rigid piece. |
| Snap and measure | Snap to endpoints, midpoints, edges, faces and axes. Show the active inference and allow an axis or plane lock. Accept typed lengths and angles during the gesture. |
| Group and reuse | Group pieces to move them together. Save the resulting Bauteil to the library and place independent copies of that revision in the Bühnenbild. |

When a face, edge or vertex moves, the connected geometry follows. Preserve planar faces where possible. If a move requires a fold, preview the new crease before committing it. If a modification would leave a solid self-intersecting or otherwise invalid, retain the last valid geometry and show the affected area with a short explanation. A gesture produces one undo entry. Escape cancels the preview.

The product scope is direct modelling for scenic construction. Precision comes from snapping, work planes and typed dimensions. A general sketch constraint solver, a user-facing feature timeline and a formula-driven rebuild system are outside this decision. A Bauteil with several standard sizes can expose named variants backed by saved geometry. Existing specialised behaviours, such as moving a door leaf, can use explicit child poses or scene state without becoming a general CAD feature system.

## Editable geometry and saved revisions

- Store an application-owned, versioned geometry document in part-local millimetres. It represents groups, bodies, faces with boundary loops, shared edges, vertices and the supported curves. The document can hold open edges and planar faces during modelling. Closed bodies support solid operations and volume. Open surfaces can be valid saved scenery when they are usable for placement.
- Preserve the editable result of each committed gesture. Undo belongs to the editing session. Reopening a revision restores the geometry that was saved and allows further direct edits. Scene objects continue to pin an immutable Bauteil revision and an optional named variant.
- Maintain stable application identities for bodies and for geometry referenced by finishes, connectors or ongoing edits. Carry those references forward where the result is unambiguous. When a cut removes or ambiguously splits a referenced face, surface the affected assignment for review. A transient kernel ID or render triangle index cannot serve as a saved reference.
- Keep physical pieces distinct inside a group. A plywood face and its frame can move together while remaining separately editable and countable. A surface finish describes appearance. Stock material, blank dimensions and hardware describe construction. Derive finished dimensions and weight where the geometry and material warrant it, and use explicit stock information where a finished shape cannot identify its starting blank. A geometry-only Bauteil can be placed with construction quantities left unspecified.
- Keep imported meshes as reference or display geometry inside a Bauteil. Their tessellation and bounds support display and placement. Editing connected model faces applies to geometry authored in the Designer. Standalone Requisiten follow [ADR 0013](0013-requisiten-mesh-assets.md).

## Geometry engine

Evaluate [Solidcore](https://github.com/tangency-labs/solidcore) as the first candidate for solid construction, extrusions, Boolean operations and geometry queries. Its Rust library targets WebAssembly and represents solids as boundary geometry. The [high-level Boolean status](https://tangency-labs.github.io/solidcore/units/boolean.api_brep.html) still lists partial coverage. A Rust-to-JavaScript adapter and a browser worker would keep kernel evaluation behind the Designer's editing commands. The viewport owns hit testing, snapping and interactive feedback. The edit implementation owns the rules for finding closed regions, reshaping neighbouring faces, previewing folds and carrying references forward. Those rules are required even if the kernel handles the resulting solid.

Keep the saved document independent of the kernel’s serialized bodies. The integration must round-trip the supported geometry and return enough information to identify which faces survived, split or disappeared. Test the same candidate on local edits as well as cuts. A working extrusion and subtraction API alone leaves the hardest interaction unproven. Kernel adoption is provisional until the test below passes on representative parts in the browser.

## Place the result in a Bühnenbild

Publish the editable revision and its placement representation together. Generate an indexed mesh with correct openings, silhouettes, hard edges, normals and finish assignments. Triangulate planar regions directly and tessellate curved regions to a defined error tolerance. Measure triangle counts and visual deviation with representative parts before selecting default tolerances. This keeps visible detail where it matters while letting the Scene Designer reuse geometry across placements of the same revision and variant.

The placement representation includes bounds, plan geometry, insertion point, orientation, finish references and any explicitly authored connectors or supporting surfaces. The Scene Designer can insert, position, rotate and draw a Bauteil using that representation without loading the modelling kernel. Construction drawings and exchange exports derive from the same revision, with dimensions and outlines taken from geometry rather than inferred from render triangles. An update to a placed Bauteil is an explicit action. Frozen documents continue to use the geometry or issued PDF captured for that revision.

## Effect on previous decisions

- [ADR 0009](0009-parametric-parts-one-object-model.md) keeps the one-object Bühnenbild and immutable Bauteil revisions. This ADR replaces its formula-body storage requirement and reopens the rejected geometry kernel decision. The earlier decision assumed that sheets, holes and beams covered the authoring need. General face, edge and vertex editing changes that assumption.
- [ADR 0011](0011-face-openings-sketcher.md) established how to draw openings visually. The default workflow now draws and edits those openings directly in the 3D view. Solidcore can be used independently of SolidCraft. Embedding SolidCraft or adopting its native document format is outside this decision.
- [ADR 0012](0012-designer-direct-modelling.md) established model-first editing in the viewport. This ADR extends that workflow to editable topology and replaces field writes as the general editing mechanism. Groups and components remain useful when they correspond to pieces the crew wants to move together or reuse.
- A breaking version of the Bauteil document and library exchange format is allowed. Decide conversion, archiving or reseeding explicitly before cutover, including how existing Bühnenbild references and issued documents will be handled. Storage compatibility is a design choice. This ADR does not approve deleting existing data.

## Alternatives considered

- **Continue extending box, beam and sheet handles.** This is efficient for standard shapes and predictable cut lists. It requires a new special case whenever a technician draws and edits geometry outside those known forms.
- **Save the render mesh as the authoring model.** This makes playback simple, but introduces triangulation edges into picking and loses the original planar regions and curved boundaries that drawing and editing rely on.
- **Adopt a full parametric CAD document or embed SolidCraft.** This provides feature replay and constraints at the cost of shaping the workflow around feature construction and dependency management. The primary audience needs to draw and manipulate scenery directly.

## First end-to-end acceptance check

Have a theatre technician with no CAD experience create a tapered plywood piece from a rectangle. They should pull it to a typed thickness, move an edge to taper the piece, rotate a selected edge, and draw a second outline on the resulting face. Push that outline through, then move a corner and confirm the adjacent geometry follows. Also test a blind recess and an opening that meets an outer edge. Exercise snapping, one-step undo and cancellation during the sequence.

Save the Bauteil, place several copies in a Bühnenbild, and verify their shared geometry, plan outline, dimensions and insertion point. Reopen the Bauteil and edit an edge created by the cut. Save a new revision and verify that earlier placements still point to the earlier shape. Verify that an unfinished open contour can coexist with a valid solid during authoring, that an invalid drag leaves the previous shape intact, and that a part can be placed without construction metadata. Add stock metadata to the plywood piece and check that the cut list describes the blank while the drawing describes the finished piece.

Use this check to decide whether to adopt Solidcore and whether saved geometry, selection ownership and placement output are ready for the storage cutover. Record modelling response times, mesh size and curve deviation on representative parts during that evaluation.
