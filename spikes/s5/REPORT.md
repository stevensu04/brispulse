# Spike S5 — Footprints under landmarks

Phase 0 spike S5 of `BRISPULSE-RIDE-MODE-DESIGN.md` (§3.4, §3.5, §6). Run on 2026-11-29.

**Question:** can the footprints under the two M6 landmarks (Wheel of Brisbane, Story Bridge) be hidden from OpenFreeMap's building extrusions with a filter on the feature ID, so that no footprint shows through either model?

## Verdict

**The ID filter itself works: GO for the mechanism.** It hides exactly the feature it names, and nothing else (one feature and one polygon removed, checked at zoom 16 and 18).

**As the only method, it fails: NO-GO.** OpenFreeMap merges many buildings into one multi-part feature with one shared ID. Three of the four footprints under the Wheel belong to such a feature (ID `16784030`, 5 m tall). So does every footprint that overlaps Story Bridge. Hiding those IDs would also remove hundreds of other buildings across South Bank, the CBD and Kangaroo Point (screenshots 3 and 5).

**M6 can still go ahead, using the fallback:**
- **Wheel of Brisbane:** hide `5895336052` by ID. Also widen the model's base into a low boarding pavilion that encloses the merged footprints: about **32 m (east–west) × 30 m (north–south), at least 5.5 m tall** (details below). The footprints are the real boarding roofs, so modelling them is faithful to the site.
- **Story Bridge:** nothing to hide, and nothing could be hidden anyway. Instead, the model must keep a minimum deck height (table below). The low buildings (4–5 m) sit fully under the deck, which is correct. The taller ones (26 m, 15 m) overlap the deck edge by only ≤ 2.2 m.

The spike's go criterion was "no footprint shows through either model". It is met only with this fallback.

## Method

- `spikes/s5/index.html` is a stand-alone page outside the product app. It loads MapLibre GL JS **6.18.0** (the version in `frontend/package.json`, loaded from unpkg; the worker is loaded as a blob because a module worker cannot start from another origin). It uses OpenFreeMap's `positron` style and adds a `fill-extrusion` layer on `building` that reads `render_height` and `render_min_height`.
- The hide filter is `["!", ["in", ["id"], ["literal", ids]]]`. It goes on the extrusion layer **and** on the style's own 2D `building` fill layer, so no flat footprint is left behind.
- **Analysis overlay:** the page splits every loaded `building` feature into its single polygons. It keeps the polygons that overlap a landmark zone, measuring the overlap on a 1 m grid. Each one is marked hideable only if its ID has exactly one polygon in the loaded tiles. The zones are:
  - **Wheel:** a 30.7 m radius around the Wheel's OSM node (`2512789117`, `attraction=big_wheel`). This is the half-diagonal of the 59 × 17 m base, so the zone holds every footprint the base can reach at any rotation.
  - **Story Bridge:** the two OSM `man_made=bridge` outlines named "Story Bridge", ways `507264554` (the river span and the north end) and `502370129` (the southern approach over Kangaroo Point).
- **Exactness check:** in the page, the filter was toggled off and on in place, waiting for `idle` each time. The rendered features were then compared by ID and polygon count.
- **Requests:** the map was only viewed normally in the in-app browser; no tiles were requested by script. OSM metadata came from a few single requests: two small Overpass queries and some OpenStreetMap API lookups of single objects.
- **Running it:** `python3 -m http.server 8765 --directory spikes/s5`, then open `http://localhost:8765/`. The comment at the top of the page lists the URL parameters: `view=wheel|bridge`, `hide=0|1`, `ids=…`, `mark=…`, `parts=0`, and camera overrides.

## Finding: merged multi-part building features

The layer's features carry IDs, but a feature is not always one building:

- In the tiles loaded around Story Bridge: 170 single-polygon features with IDs ending in **2**, 179 multi-polygon features ending in **0**, 73 single-polygon features ending in **0**, and none ending in 2 that had more than one polygon.
- **IDs ending in 2** behave as §3.4 says: drop the last digit and you get the OSM way (ticket office `5895336052` → way `589533605`).
- **IDs ending in 0** are merged groups. Their ID is that of one arbitrary member, often far away:
  - `16784030` → relation `1678403`, "Galleria Apartments", Tribune Street. It covers 158 polygons in one South Bank tile, including three under the Wheel.
  - `98897590` → relation `9889759`, "Petrie Point". It had 1,223 polygons in the loaded tiles.
- One building cut by a tile edge can carry a different merged ID in each tile. OSM way `643083489`, under the southern approach, is `407166230` in one tile and `279518690` in the next.
- **Consequence:** only IDs that are not merged (ending in 2 in this sample) are safe to list in the manifest. A merged ID must never be listed. Merging also depends on OpenFreeMap's build, so it can change with any tile refresh.

## Footprints found

### Wheel of Brisbane (anchor: OSM node 2512789117, 153.0208953, -27.4753229)

Offsets are local metres from the anchor (+x east, +y north). Heights are `render_height`.

| Tile ID | OSM way | What | h (m) | Offset bbox x / y (m) | Hide by ID? |
| --- | --- | --- | --- | --- | --- |
| `5895336052` | 589533605 | The Wheel of Brisbane Ticket Office (`building:levels=0`) | 0 | −12.4…−3.4 / 9.5…17.9 | **yes**: verified, only this feature disappears |
| `16784030` (polygon) | 1457041360 | `building=roof`, east of the anchor | 5 | −1.5…15.4 / −7.3…14.3 | no (merged) |
| `16784030` (polygon) | 1457041353 | `building=roof`, over the ticket office | 5 | −15.3…1.1 / 13.2…22.7 | no (merged) |
| `16784030` (polygon) | 1457041352 | `building=yes`, small kiosk | 5 | −16.4…−10.0 / 4.8…10.0 | no (merged) |

The OSM ways were matched by their first vertex: the tile and OSM agree to within about 1 m.

**The base the model must cover:**
- The bounding box of the three merged polygons is x −16.4…15.4, y −7.3…22.7 around the anchor. That is about 32 × 30 m, off-centre to the north.
- In longitude and latitude: 153.0207293–153.0210512 E and −27.4753889 to −27.4751176.
- A pavilion or plinth in the Wheel model at least 5.5 m tall that covers this area hides all three; the 5 m boxes then sit inside the model.
- The ticket office is 0 m tall, so its extrusion is flat. It still needs hiding: it is drawn in the 2D `building` layer, and it would z-fight with the model's ground face.

### Story Bridge (OSM ways 507264554 + 502370129, 985 m from end to end)

Polygons that overlap the bridge outline. "Station" is the distance south from the bridge's north end (latitude −27.4617). The south river pier is at about station 440 m, where the two outlines meet.

| Tile ID | OSM way (match) | What | h (m) | Overlap | Max depth inside outline | Station | Hide by ID? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `98897590` | 679146305 | Crystalbrook Vincent (Howard Smith Wharves) | 5 | 414 m² | 13.5 m (fully under) | ≈ 40 m | no (merged) |
| `98897590` | 58693374 | Felons Brewing Co | 5 | 137 m² | 13.5 m (fully under) | ≈ 100 m | no (merged) |
| `103863360` | 598658300 | apartments, 7 levels | 26 | 45 m² | 1.9 m (edge sliver, east side) | ≈ 555 m | no (merged) |
| `98897590` | 683621107 | retail | 5 | 6 m² | 0.1 m | ≈ 600 m | no (merged) |
| `145982100` | 598658311 | residential, 2 levels | 8 | 14 m² | 0.7 m | ≈ 635 m | no (merged) |
| `108362800` | 598658290 | retail, 4 levels | 15 | 40 m² | 2.2 m (edge sliver, east side) | ≈ 745 m | no (merged) |
| `407166230` + `279518690` | 643083489 | `building=yes`, 1 level, under the approach (cut by a tile edge) | 4 | 997 + 324 m² | 13.4 m (fully under) | ≈ 800 m | no (merged) |

- **No footprint under Story Bridge is hideable by ID, and none needs to be.** They are real buildings under or beside the deck.
- **Rule for the modeller** (M6 has flat ground, no terrain): wherever a building above overlaps the deck, the deck's underside must be higher than that building.
  - ≥ 6 m over Howard Smith Wharves (stations 0–110 m).
  - ≥ 26.5 m up to station ≈ 560 m.
  - ≥ 15.5 m up to ≈ 750 m.
  - ≥ 4.5 m at ≈ 800 m.
- **Alternative:** inset the deck's eastern edge by 2.5 m from the OSM outline between stations 540 and 760 m. The two tall slivers then fall outside the deck.
- With a deck that ramps straight down to the ground at the southern end, the 26 m and 15 m slivers would poke through. So the ramp profile has to respect the table above.

**Bonus for the manifest's `span` (§3.5, §4.7):** the end midpoints of the OSM bridge outline are
- north: `[153.035693, -27.461708]`
- south: `[153.035744, -27.470623]`

## Manifest entries ("footprints to hide")

```jsonc
// Wheel of Brisbane
"hideTileIds": [5895336052],                                  // unmerged only
"osmFootprints": [589533605, 1457041352, 1457041353, 1457041360], // all footprints under the model (for V1's own tiles)
"baseCover": { "minHeightM": 5.5, "bboxLonLat": [153.0207293, -27.4753889, 153.0210512, -27.4751176] }

// Story Bridge
"hideTileIds": [],
"osmFootprints": [],     // nothing to remove; deck clearance rule instead (REPORT.md table)
"span": [[153.035693, -27.461708], [153.035744, -27.470623]]
```

## Screenshots

| File | Shows |
| --- | --- |
| `wheel-1-before.jpg` | ID filter off. Ticket office in red; dashed circle = reach of the 59 × 17 m base; orange outlines = the merged 5 m polygons under the Wheel |
| `wheel-2-after.jpg` | ID filter on (`5895336052`). Only the ticket office is gone; the merged 5 m polygons remain |
| `wheel-3-merged-feature-16784030.jpg` | Everything that shares the ID `16784030` (red): what hiding that ID would remove |
| `bridge-1-overlaps.jpg` | Story Bridge outline (dashed) and the overlapping polygons, all from merged features |
| `bridge-2-merged-ids-marked.jpg` | Everything that shares the overlapping IDs (red) |
| `bridge-3-merged-ids-hidden.jpg` | The same IDs hidden: most low buildings on Kangaroo Point and the north bank vanish |

## Changes the design plan needs

1. **§3.4.** Add that OpenFreeMap merges buildings into multi-part features with one shared ID. Such an ID belongs to one arbitrary member and can differ between tiles. Only unmerged features (IDs ending in 2 in our sample) can be hidden by ID. Change the fallback wording from "if an ID ever changes" to "for footprints inside merged features, and if an ID changes".
2. **§3.5 manifest.** Split "the OpenStreetMap footprints to hide" into:
   - `hideTileIds`: unmerged tile IDs only;
   - `osmFootprints`: OSM way IDs of every footprint under the model, which V1's own tiles drop at build time;
   - `baseCover`: the area and minimum height the model's base must enclose.
3. **§3.5 modelling rules / S6.** The Wheel model includes a boarding pavilion of at least 5.5 m covering the `baseCover` box above. Story Bridge gets the deck-clearance rule (or the 2.5 m inset) from the table above.
4. **M6.3 (§6).** At load, check that every `hideTileIds` entry is present among the rendered features. If one is missing or has become multi-part, log a warning, because each OpenFreeMap rebuild can change IDs. The check is cheap and uses no extra tile requests.
5. **V1 own tiles (§3.4).** This spike makes the case stronger: dropping footprints by OSM way ID before any merge is the only exact method.
