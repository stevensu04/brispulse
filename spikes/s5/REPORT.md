# Spike S5 — Footprints under landmarks

Date: 2026-11-29. Question (BRISPULSE-RIDE-MODE-DESIGN.md §6, Phase 0, row S5): can a filter on the feature ID hide the building footprints that would show through the two M6 landmark models (Wheel of Brisbane, Story Bridge)?

## Verdict

**The ID filter is a NO-GO as the general mechanism. S5 passes only with the fallback: the model covers the footprints.**

- The filter works exactly as intended on a footprint that is a feature of its own. Hiding `5895336052` (the Wheel of Brisbane ticket office) removed that footprint and nothing else: 22 rendered footprints before, 21 after, and the only one missing was the ticket office.
- Most footprints are not features of their own. In OpenFreeMap's tiles, all buildings in a tile that share the same attributes are merged into one multipolygon feature with one ID. At the Wheel, the four footprints standing where the model goes all belong to feature `16784030`, which also holds dozens of unrelated buildings across South Bank: 47 polygon parts in one view, only 4 of them at the Wheel. Under Story Bridge, every footprint that touches the deck belongs to one of seven merged features. One of them has about 1,230 polygon parts in the bridge view. Hiding any of these IDs wipes out large parts of the city (screenshots 4 and 6).
- Recommended for M6, and adopted below: list **no** IDs in the manifest for either landmark. Cover the footprints with model geometry instead: a boarding-station block for the Wheel, and an inset deck for Story Bridge.

## Method

1. `spikes/s5/index.html`: MapLibre GL JS 6.18.0 (the version `frontend/package.json` resolves to), loaded from jsDelivr as an ES module. It uses OpenFreeMap's Positron style, the same as the app, plus a `fill-extrusion` layer on `building` that uses `render_height` / `render_min_height`. The ID filter is `["!", ["in", ["id"], ["literal", [...]]]]`. It is applied to the extrusion layer and to the style's flat `building` fill, so no flat footprint is left behind. The tiles are build `20261122_124456_pt`; `planet` and `backup_planet` both point at this build.
   - URL parameters: `view=wheel|bridge`, `filter=off`, `hide=<ids>` (extra IDs to hide), `mark=<ids>` (drawn violet), `zoom`, `pitch`, `bearing`. With the filter off, IDs on the hide list are drawn orange. Clicking a building shows its feature ID.
   - Console helpers: `nearWheel(m)` and `underStoryBridge(m)` list every rendered footprint, one polygon part at a time, within `m` metres of the wheel's OSM node or the Story Bridge deck outline. They read only what normal viewing has already rendered (`queryRenderedFeatures`), so they fetch nothing extra.
   - Run it with `python3 -m http.server 8735 --directory spikes/s5`, then open `http://localhost:8735/`.
2. Ground truth from OpenStreetMap: four single `map?bbox=` calls to the OSM API (wheel area, two Story Bridge areas) and a handful of single-element lookups. The tiles were only ever viewed in the browser; there were no scripted tile downloads.
3. Matched each rendered footprint part to its OSM way by centroid (all within 4 m).
4. Toggled the filter in the browser and compared the rendered footprint parts before and after.

## Finding: how feature IDs behave in these tiles

- **Suffix 2 means one OSM way.** The ID divided by 10 is the way ID. Verified for the ticket office: rendered polygon `5895336052` matches the outline of way 589533605.
- **Suffix 0 means a merged feature.** It is one MultiPolygon holding every building in the tile that shares the same `render_height`, `render_min_height`, `colour` and `hide_3d`. Evidence:
  - In every rendered tile inspected (15 tiles, cut from 4 z14 source tiles), the number of features equalled the number of distinct attribute combinations.
  - Every multi-part feature had suffix 0.
  - The ID matches neither the parts nor their location. `16784030` would be OSM relation 1678403, Galleria Apartments on Tribune Street, yet the feature includes the canopies at the Wheel. `3562082910` would be way 356208291, "The Milton" (an apartment tower in another suburb).
  - This is consistent with Planetiler's z14 post-processing, which merges same-attribute buildings to shrink tiles. That explanation is an inference; the behaviour itself was observed.
- The data stops at z14 (`maxzoom: 14`), so every ride-mode zoom shows this z14 merge. At z13 the small buildings at the Wheel are not in the tiles at all, so there is nothing to hide there.
- The feature IDs come from a weekly build. A building stays unmerged only while no other building in its z14 tile has the same attributes. The ticket office is unmerged because its `building:levels=0` gives `render_height` 0. If anyone adds another 0-height building in that tile, it merges, its ID changes, and the filter silently stops matching.
- The design plan's earlier check (§3.4: "all 146 buildings had a unique ID") was right that IDs are unique per feature. But a feature is not a building.

## IDs found

### Wheel of Brisbane

The Wheel itself is OSM node 2512789117 (`attraction=big_wheel`, `height=60`) at 153.0208953, −27.4753229. It is a point, not a building, so the tiles hold no footprint for it.

Footprints within 25 m of the node. Offsets are in metres east (x) and north (y) of the node:

| OSM way | What | Extent x / y (m) | Tile feature | Height in tiles | ID filter usable? |
| --- | --- | --- | --- | --- | --- |
| 589533605 | Ticket office (`building=retail`, `building:levels=0`) | −13…−3 / 10…18 | `5895336052` (own feature) | 0 m (flat) | **Yes**: verified, hides only itself |
| 1457041360 | Roof/canopy (`building=roof`, `layer=1`) at the wheel's base | −2…15 / −7…14 | part of `16784030` | 5 m | No (merged) |
| 1457041353 | Roof/canopy around the ticket office (`building=roof`, `layer=1`) | −16…1 / 13…23 | part of `16784030` | 5 m | No (merged) |
| 1457041352 | Small building (`building=yes`) | −17…−10 / 5…10 | part of `16784030` | 5 m | No (merged) |

The canopies are open roofs in reality, but `render_min_height` is 0, so they are drawn as solid 5 m boxes. Canopy 1457041360 surrounds the wheel's lowest point, so it would cut into the rim and the legs. The Nepalese Pagoda (way 23731495 and two others, 37–54 m east) is outside the model and should stay.

### Story Bridge

Deck outline: OSM ways 502370129 (south approach) and 507264554 (main span), both `man_made=bridge`. **No footprint lies under the span over the river**, which is the part the CityCat passes under. The footprints that touch the deck outline, within 5 m, are all at the two ends, and all of them are in merged features:

| Tile feature (merged) | Height | Polygon parts in view | OSM ways touching the deck (distance) |
| --- | --- | --- | --- |
| `98897590` | 5 m | ~1,230 | North end, under the deck at Howard Smith Wharves: 679146305 Crystalbrook Vincent (0 m), 679146312 Mr Percival's (0 m), 58693380 (2 m), 58693374 Felons Brewing Co (2 m). South end: 683621107 retail (0 m), 598472326 Queensland Multicultural Centre (3 m), 598658298 (1 m), 598658305 (2 m) |
| `103863360` | 26 m | 5 | 598658300 apartments (0 m), 598658316 apartments (3 m), 50127190 apartments (1 m) |
| `136055030` | 30 m | 7 | 598658314 apartments (3 m) |
| `108362800` | 15 m | 20 | 598658290 retail (0 m), 643083485 (2 m), 598658307 (3 m) |
| `145982100` | 8 m | 47 | 598658311 (0 m), 50127179 Story Bridge Adventure Climb office (1 m), 50127178 4EB FM (1 m), 643083483 (2 m), 643083484 (3 m) |
| `263856370` | 11 m | 29 | 50127172 Story Bridge Hotel (0 m) |
| `407166230` | 4 m | 23 | 643083489 (0 m), 598658309 (0 m) |

At the north end the buildings really do stand under the deck. In the tiles they are 5 m tall, far below the deck, so they do not show through and should stay. On the Kangaroo Point approach, apartment blocks of 26–30 m touch or overlap the outline by 0–3 m, which is typical OSM edge error. Whether they poke through the model depends on how high the model's approach deck is at that point, which S6/M6 decide.

### What the manifest's "footprints to hide" should hold

- **Wheel of Brisbane:** `[]` (recommended). `[5895336052]` would also work but is not needed, because the boarding block below covers the ticket office as well.
- **Story Bridge:** `[]`.

## Screenshots

1. `wheel-1-before.jpg`: filter off; the ticket office (`5895336052`) in orange.
2. `wheel-2-after.jpg`: filter on; only the ticket office has gone, and everything else is unchanged (22 → 21 rendered parts).
3. `wheel-3-merged-feature.jpg`: feature `16784030` in violet: the canopies at the wheel's base plus about 40 other buildings in view (47 polygon parts).
4. `wheel-4-merged-feature-hidden.jpg`: what hiding `16784030` does. The canopies go, but so do the pagoda, buildings on Grey Street and others.
5. `bridge-1-merged-features.jpg`: the seven merged features touching the Story Bridge deck, in violet.
6. `bridge-2-merged-features-hidden.jpg`: what hiding them does. Most of Kangaroo Point and Fortitude Valley disappears.

## Fallback: what widening the base needs

- **Wheel of Brisbane (for S6, the Blender model):** add a boarding-station block to the model that encloses the canopy footprints. Relative to the anchor (the OSM node), it spans x −17…15 m and y −7…23 m (about 32 × 30 m, axis-aligned to east/north), with an extra 0.5 m on each side, and its top at least **5.5 m** above ground. The tiles draw these footprints 5 m tall; the extra 0.5 m avoids z-fighting. It can be one low slab or a few canopy shapes on posts, as long as the 5 m boxes stay inside it. That costs a few dozen triangles. The real wheel does have a boarding canopy and a ticket office here, so the block reads as part of the attraction. It also covers the ticket office, so no ID filter is needed.
- **Story Bridge:** "widen the base" does not fit a line landmark. Instead:
  1. Nothing is needed over the river span.
  2. At the north end, keep the buildings; they really are under the deck.
  3. On the Kangaroo Point approach, inset the modelled deck about 3 m from the OSM outline on each side, so the 0–3 m edge overlaps fall outside it.
  4. Once the model is placed in M6, check the approach with `underStoryBridge()` and a visual pass. If a 26–30 m block still cuts the deck, trim the approach model there rather than hide anything.

## Changes the design plan needs

1. **§3.4, buildings and basemap:**
   - Replace "hidden with a filter on the feature ID" with "covered by the model's own geometry (a base block, or an inset deck for bridges)".
   - Add the finding: a tile feature is the set of all buildings in the tile with identical attributes; only features whose ID ends in 2 are a single OSM way (ID ÷ 10).
   - Correct the claim that the unique IDs mean unique buildings.
2. **§3.5, manifest:**
   - Keep `footprints to hide` as an optional field, empty for both M6 landmarks.
   - The app should accept an ID only if, at load time, `querySourceFeatures` shows it as a single Polygon within a set distance of the landmark's anchor. Otherwise it ignores the ID and logs a warning, so a weekly rebuild can never hide half a suburb.
   - Add the boarding-block extents above to the Wheel's modelling notes, which S6 uses.
3. **§6, Phase 0, S5 row:** record the result: ID filter NO-GO as the mechanism, GO with the model-covers-footprint fallback.
4. **M7, The Star Brisbane:** its many footprints will almost certainly sit in merged features too. Plan it after the V1 self-built tiles (which drop landmark footprints at build time), or budget a client-side split: find the merged features touching the landmark at runtime, hide them by ID, and re-add their other parts from a GeoJSON source. That split also works with any ID, but it is more code than M6 needs.
