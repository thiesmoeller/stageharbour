---
status: accepted
---

# Spielstätte hall walls are an editable-geometry shell; fittings stay catalog Bauteile

The Bühnenbild only places published Bauteile (position, snap, joints, options). The Spielstätte must describe irregular halls — including curved walls — that a single configurable `Wall` box cannot express. The **Hallenschale** (venue shell) is therefore the same application-owned **editable geometry** document used for Bauteile ([ADR 0014](0014-direct-geometry-for-bauteile.md)), authored with the Designer tool rail (select / move / rotate / push-pull / draw). Repeated hall furniture (Stuhl, Tisch, Podest Varianten) remains catalog placements from the shared Bauteil library. This amends [ADR 0009](0009-parametric-parts-one-object-model.md) (“the venue shell stays coded”).

## Decisions

- **Hybrid venue.** Freehand shell for the hall fabric; catalog Bauteile for fittings. One library, tagged for venue vs scenic use — not a second catalog.
- **Shell = `GeometryDocument`.** Stored on `VenueGeometry` as `shell`. Venue versions keep publishing a new row; editing the shell is an explicit save.
- **Hard cut for hall walls.** Rectangular `walls[]` (and inline openings) migrate into the shell and stop being the authoring source. Destination: no dual write path for new hall walls.
- **First slice.** Draw + push/pull + select/move enough for a **curved wall with thickness and one opening**. Edges remain line segments today; curves are tessellated polylines until arc curves exist in the geometry schema. Multi-opening CSG limits from the Designer kernel still apply: prefer one through-opening per body, or encode door bites in the plan footprint.
- **Bühnenbild stays catalog-strict.** Größe ziehen only within catalog / Variante rules ([ADR 0015](0015-podeste-geometry-cutover.md)); no Designer modelling rail on the scene.
- **Tool keys.** Shared Space / M / Q / P across Designer and Raumsicht; venue shell modelling reuses `MODEL_TOOLS` when the rail mounts.

## Considered and rejected

- **Designer-style free modelling on the Bühnenbild.** Breaks “catalog only” and recreates Altbestand dual paths.
- **Venue-only fabric Bauteile for every curve.** Forces every odd hall into the library; wrong for one-off shells.
- **Shell as a pinned library Bauteil (“Hallenschale” part).** Awkward for venue versioning and adaptations.
- **Keep coded two-point walls forever and only add an arc tool.** Insufficient for irregular halls; would fork a second modeller.

## Consequences

- Plan, Raumsicht, push-pull, exchange and wall-type/door fixtures that assume `walls[]` boxes must move to shell meshes (and catalog doors) in follow-up cuts. Migration helpers convert existing box walls into shell bodies on open.
- Payload size: geometry shells can approach the venue PUT body limit; measure and raise consciously if needed.
- Help and CONTEXT speak of Hallenschale vs Bauteil placement.
