---
status: accepted
---

# Podeste use geometry-backed catalog Varianten

[ADR 0014](0014-direct-geometry-for-bauteile.md) made editable geometry the authoring source for Bauteile. For Podeste we hard-cut on that model: Bühnenelement and Steckfuß bake classic formula parts into geometry-backed catalog Varianten (named sizes such as 2×1 m); walls follow later. The Bühnenbild shows the placement mesh of those Varianten; formula bodies remain only where they name stock materials for weight. Free-mm Altbestand height and size are dropped — enlarging a podium keeps one Bühnenbild object whose outline snaps to the 0.5 m stage-deck grid and is covered by tiling catalog modules, each with four unshared Steckfüße. Connector and face keys stay stable across Varianten; tiled modules namespace as `mN/…`; the walkable surface is the union of module tops. On layout open, existing free Altbestand placements convert by snap/tile; there is no soft dual path.
