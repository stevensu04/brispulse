# BrisPulse — Ride Mode: System Architecture & Product Design Plan

**Status:** Proposed, for owner and developer evaluation (2026-11-29). Nothing in this document is built yet. Revised the same day after a hiring-manager and product-engineer review: **M6 is now a lean CityCat vertical slice** built for a strong demo (§6), and several items moved to M7 or M8.
**Milestones covered:** M6 (MVP), M7 (V1), M8 (V2). Progress is recorded in the [Implementation Roadmap](BRISPULSE-IMPLEMENTATION-ROADMAP.md), not here.
**Builds on:** [Architecture](BRISPULSE-ARCHITECTURE.md) (especially §19, live-only deployment), [Data source research](BRISPULSE-DATA-SOURCE-RESEARCH.md).

Labels, as in the other BrisPulse documents: **[V]** verified by measurement or by reading the source; **[A]** assumption still to be checked; **[P]** proposal that needs owner approval.

## Owner decisions this plan follows (2026-11-29)

| Topic | Decision |
| --- | --- |
| Where it lives | Inside BrisPulse, as a new "Ride" view, not a separate app |
| First experience | (a) Passenger ride-along first, then (d) remote viewing, then (b) walking. **No driving navigation** |
| Platform | Installable web app (PWA) with partial offline use; no App Store. Test devices: iPhone 13 Pro and iPhone 18 Pro. M6 runs in a Safari tab; installing and offline use arrive in M7 |
| Stack | TypeScript web: the existing React + MapLibre app, with three.js for 3D models. Unity/C# and Google Photorealistic 3D Tiles are out |
| Camera | Third-person, following the vehicle |
| Visual style | Low-poly / white-box city, hand-modelled landmarks |
| Budget | At most US$3-5 a month, preferably US$0. No always-on paid server. Any paid storage must have usage alerts |
| Data age | Data older than three years is acceptable; map data refreshed every six months |
| Area | Start with CBD + South Bank + Kangaroo Point, expand to Greater Brisbane, maybe all of TransLink's South East Queensland network later |
| Brisbane character | Day/night synced to Brisbane time (from M7; until then the light follows the app's light or dark theme); decorative weather only; trees at their real positions; CityCat ferries moving on the river from live positions |
| No signal (tunnels) | The vehicle keeps moving on an estimated position |
| Licences | OpenStreetMap's ODbL accepted |
| Purpose | A portfolio piece: practical first, with at least one feature existing apps do not have |
| M6 scope (after review) | A CityCat vertical slice: one river route, two landmarks, all three differentiating features visible, and a Replay page that demos without waking Render. Buses run in M6 but only the CityCat ride decides when M6 is done. Items moved out are listed in §6 |
| Recorded replays | Allowed as fixed test data in the repository, always labelled **REPLAY · recorded &lt;date&gt;**. This is not stored history: nothing accumulates on the server (Architecture §19 still holds) |
| Repository | The data pipeline and the GitHub Pages output stay in this repository for M6; a separate data repository is reconsidered only when V2's large files arrive |

## 1. Product vision and core loop

### 1.1 Vision
While riding a Brisbane bus, train or CityCat, the rider sees their vehicle moving through a low-poly 3D Brisbane, knows how many stops remain and when they arrive, and can tell how sure the app is about that. Anyone outside Brisbane can open the same view and follow any vehicle that is running right now.

The view serves BrisPulse's original aim, lowering a traveller's stress: the rider should not have to keep checking the window to know where they are or when to get off.

### 1.2 Users and scenarios, in build order
1. **Passenger (a):** on board, phone in hand, wants position, stops remaining, arrival time and a warning before their stop.
2. **Remote viewer (d):** a recruiter, a tourist planning a trip, or anyone curious; picks a live vehicle and watches it. This scenario comes almost free from (a) and is what makes a LinkedIn demo work outside Brisbane.
3. **Walker (b), V2 only:** the last walk from the alighting stop to a destination.

**Non-goals:** driving navigation; turn-by-turn walking navigation in the MVP; photorealistic streetscape; stored history (Architecture §19 still applies); user accounts.

### 1.3 Passenger journey
1. Opens BrisPulse (from the home screen once it is installable, M7) and taps **Ride**.
2. **Finds the ride** in one of three ways:
   - **Watch live (M6):** a **Ride** button in the existing map's vehicle details, next to "Route … details" (`frontend/src/views/MapView.tsx`). This is also the remote-viewer entry.
   - **By route (M6):** a **Ride** button on each running trip in the existing Routes view (`frontend/src/views/Routes.tsx`), so the existing route search is reused and no new picker is built.
   - **Near me (M7):** the phone's location is read once. Nearby stops are found **on the device**, from a stop list it has downloaded, so the location never leaves the phone. The rider picks a stop and then an arriving trip. Moved to M7 because a remote interviewer in Sydney or Taipei finds no stops near them.
3. **Optionally sets the destination stop** from the trip's remaining stops.
4. **Ride view:**
   - a 3D third-person camera follows the vehicle;
   - the overlay shows the next stop, stops remaining, arrival time at the destination with a range bar that widens with uncertainty, a large data-state label (LIVE / ESTIMATED / STALE), and the on-time track bar (§1.5).
5. **Window-side guide:** when a landmark comes into view, a card says which side it is on (for example "Wheel of Brisbane · on your right", or "Story Bridge · overhead") with one line about it (rules in §4.7).
6. **Approaching the destination:** "2 stops to go", then "Your stop is next", shown as banners. They work only while the app is open (see §4.6). A sound for these alerts comes in M7.
7. **Arrival (M7):** a short summary (scheduled time against actual time), then back to the map. In V2, the last walk starts from here. In M6 the ride simply returns to the map.

### 1.4 Core loops
- **Ride loop (every 10-15 s):** fetch the trip's live state → correct the position estimate → update the stops remaining, the arrival time and the data state → raise an alert if a threshold was crossed.
- **Frame loop (every frame, at the target frame rate):** read the estimated position for "now" → move the camera rig → update the vehicle model, landmarks and guide card (and the sun, from M7) → draw.
- **Remote-viewer loop:** browse the live map → follow a vehicle → switch to another vehicle or to the next ferry on the river.

### 1.5 Features no existing app offers
These are the creative part the owner asked for. Each depends only on data BrisPulse already reads. **All three are in M6**, ranked by how well they land in a silent LinkedIn video or a laggy screen share:
1. **Window-side landmark guide (the video hook).** It works out which side of the vehicle a landmark is on, from the direction of travel along the route shape and the bearing to the landmark, and handles a bridge the vehicle passes under (§4.7). It is the only one of the three a viewer understands with no narration: a recognisable landmark plus a card. It also shows the 3D side of the work (hand-modelled landmarks). It moved from M7 into M6; the landmarks and manifest it needs were already in M6.
2. **Honest certainty (the interview topic).** Each arrival time carries a range drawn as a bar that widens with uncertainty, and the data state is a large coloured label with the vehicle drawn translucent when estimated. This follows the BrisPulse rule never to present stale data as live, and is the deepest thing to discuss in an interview (6-36 s report lag, the 90 s limit, dead reckoning). It is invisible unless the demo shows a signal loss, so the demo is scripted around one (§6, M6 demo).
3. **Ghost vehicle, as an on-time track bar in M6.** A bar at the bottom of the overlay stands for the rest of the route, with a tick per stop, a solid dot for the vehicle, a hollow dot for where it would be if it were on time, and the delay in large text (`+2 min`). It uses the estimator's on-time position (§4.4), so it does not need `stop_times.txt`. **A 3D translucent ghost is not built** [V: S2]. Measured on CityCats, the on-time position was within ±150 m of the vehicle 36 % of the time (the ghost would overlap it), behind the vehicle 25 % of the time (under the bottom overlay), and more than 600 m ahead 25 % of the time (5 px or less at zoom 16.5, or off the screen). CityCat delays are small in time (median +1 s, p10 −136 s, p90 +158 s) but large in distance, because CityCats run at 10-12 m/s on open reaches. The track bar shows all three cases clearly.

### 1.6 Success measures [P]
| Measure | Target |
| --- | --- |
| Time from tapping Ride to following a vehicle (warm service) | ≤ 15 s, including finding the trip |
| Position error, CityCats: the estimate for each report's own timestamp, made from earlier data only, against the reported position (great-circle distance), on replayed feed data | median ≤ 40 m, 90th percentile ≤ 120 m. **Measured 28.5 / 90.4 m** with the §4.4 rules [V: S2] |
| Position error, buses (same measure) | median ≤ 60 m, 90th percentile ≤ 180 m, **recorded, not a gate**: buses stop at lights and for passengers without warning, so no estimator met 40 / 120 m [V: S2, measured 56.5 / 169 m] |
| Position the rider sees against the true position (recorded, not a gate) | Measured CityCat 31.6 / 168.8 m: what is shown is extrapolated over the report lag (about 26-56 s) |
| Arrival time error at the destination stop, 5 minutes before arrival | median ≤ 60 s, **recorded, not a gate**: the error mostly reflects TransLink's own predictions |
| Frame rate on the iPhone 13 Pro during a 30-minute replay | ≥ 30 fps sustained after 10 minutes warm (§5) |
| Mobile data used in a 30-minute ride (after the first visit) | ≤ 10 MB, recorded, not a gate |
| Replay page opening while Render is asleep | Playing within 10 s, with no request to `onrender.com` |

The targets were checked in Phase 0 (results in the roadmap). Only the CityCat position, frame-rate and replay measures decide when M6 is done; the others are measured once and written in the roadmap.

## 2. Tech stack and rationale

| Layer | Choice | Why | Rejected, and why |
| --- | --- | --- | --- |
| App shell | Existing React 19 + TypeScript + Vite app [V], made installable as a PWA in M7 (web app manifest and a service worker built with Workbox). M6 adds a second Vite entry, `replay.html`, for the Replay page (§4.8) | No rewrite. The owner wants a TypeScript web stack | Native or Unity: App Store cost and install friction; Unity web builds are memory-heavy on iOS Safari (community reports put an empty build near 200 MB) |
| Map | Existing MapLibre GL JS 6.18 [V], buildings drawn as `fill-extrusion` from vector tiles | Already in the app, free, open source, supports 3D extrusions, terrain and custom WebGL layers | Mapbox GL: paid beyond a free tier, and a licence change from MapLibre |
| 3D models | three.js, drawn inside the MapLibre scene through a custom layer | Full control of models, lights and instancing. MapLibre documents this pattern | deck.gl: a second renderer with its own camera to keep in sync. CesiumJS: a full globe engine and large download, not needed for one city [A] |
| Model format | glTF 2.0 (`.glb`) compressed with gltfpack (meshopt geometry compression, quantised positions) | Standard web 3D format; small files; fast decoding | FBX/OBJ: not web-native. Draco: larger decoder [A] |
| Sun position | Computed on the device from Brisbane time and the sun-position formulas (a small library such as SunCalc, or about 60 lines of code) | No network needed. Brisbane has no daylight saving [V: feed timezone is `Australia/Brisbane`] | A weather or sun API: unnecessary, adds a dependency |
| Routing engine | **None in the MVP.** Ride mode follows the vehicle's own route shape, so there is nothing to route. V2's last walk uses A* in the browser over a pedestrian graph built offline from OpenStreetMap footpaths | Keeps the US$0 budget and the no-server rule | OSRM, Valhalla, GraphHopper: each needs an always-on server with gigabytes of memory for a region [A], which breaks the budget |
| Backend | Existing FastAPI service, live-only (no database), on Render's free plan: 0.1 CPU, 512 MB memory [V]; uses about 110 MiB [V] | Already deployed and monitored. M6 extends the existing trip endpoint instead of adding new ones (§4.5) | A second service: more to run for no gain |
| Server data | Unchanged: no database. The schedule stays in memory | Architecture §19 | — |
| Static data hosting | **GitHub Pages**, deployed by one workflow (§4.8): in M6 the route-shape pack, landmark models and their manifest, and the Replay page with its recordings; in M7 also the stop pack. Free for a public repository, no card needed. V1 vector tiles: GitHub Pages if they fit its limits, otherwise Cloudflare R2 with usage alerts | No card, no bill, serves files over a CDN | R2 in the MVP: the MVP's files are a few megabytes, so it is not needed yet. Render static files: every data refresh would need a redeploy |
| Pipeline | GitHub Actions (free for public repositories), Python (the project's existing language), osmium, Planetiler or tippecanoe (vector tiles), GDAL (terrain), gltfpack. Blender for landmarks, by hand | Runs without a server; the results are versioned files | A cloud build server: costs money |
| Device storage | M6: the browser's normal HTTP cache. M7: Cache API through the service worker; IndexedDB for small state (the last trip and settings) | Standard and available in Safari | localStorage: too small and synchronous |
| Tests | Existing Vitest, pytest and Playwright. New: estimator tests that replay recorded feed data, and window-side guide tests (§4.7) | One position-estimation module carries most of the risk, so it gets most of the testing | — |

## 3. 3D data and asset pipeline

### 3.1 Sources

| Data | Source and licence | Coordinate system | Changes how often | Used for |
| --- | --- | --- | --- | --- |
| Route shapes, stops, trips | TransLink GTFS static zip, CC BY 4.0 | WGS84 | Republished about every two weeks (zips dated 2026-11-13 and 2026-11-28 [V]; two data points only) | Vehicle path, stop positions |
| Live vehicles and predictions | TransLink GTFS-Realtime (already collected by the backend) | WGS84 | The feed every 10-20 s, but **each vehicle's report changes only about every 30 s**; report lag median 26 s, p90 36 s, max 56 s [V: S2] | Position, predicted arrivals |
| Buildings, roads, water, trees | OpenStreetMap, ODbL. MVP: through OpenFreeMap's hosted tiles (already used). V1: our own build | WGS84 | Every 6 months (owner decision) | Low-poly city |
| Terrain (V1) | Queensland LiDAR 1 m DEM through ELVIS. Free if more than 3 years old, mostly CC BY [V: ELVIS and Queensland pages] | GDA2020 / MGA zone 56 (EPSG:7856), or GDA94 / MGA zone 56 (EPSG:28356) for older captures [A: read from each tile's metadata] | Once | Kangaroo Point cliffs, river banks |
| Street and park trees (V1) | **OpenStreetMap trees: 703 tree points in the MVP zone [V]**, plus missing trees added by hand in a small GeoJSON file (South Bank, riverside parks). Brisbane City Council's "Protected Vegetation — Council Vegetation" (CC BY 4.0) is only an optional cross-check: no Council dataset of individual street-tree points was found [V: search of the Council's open data, 2026-11-29] | WGS84 | Every 6 months | Trees at real positions |
| Landmarks | Modelled in Blender from public reference photos: by the owner by hand, except Story Bridge, which Claude modelled with a Blender script at the owner's request (2026-12-22) | Local metres, anchored in WGS84 | When a landmark changes | Story Bridge, Wheel of Brisbane, The Star Brisbane and others |

**Measured in the MVP zone** (latitude −27.4870 to −27.4580, longitude 153.0130 to 153.0420; about 3.2 km north-south by 2.9 km east-west) [V, OpenStreetMap through Overpass, 2026-11-29]:
- 4,916 building outlines and 346 building parts.
- In a smaller box over the CBD and South Bank, only 11 % of 1,351 buildings carry a `height` tag and 46 % a `building:levels` tag. **About half the buildings will be drawn at a default height** until V1 fills heights from another source (§3.4).

### 3.2 Pipeline overview

```text
  ACQUIRE                     PROCESS                          VALIDATE              PUBLISH (GitHub Pages)
  ───────                     ───────                          ────────              ──────────────────────
  TransLink GTFS zip ──auto──▶ shapes → encoded polylines ────▶ counts, sizes ──────▶ /shapes.json  (carries the feed version)
     (M6: every deploy;        stops → compact stop list (M7)                         /stops.json   (M7)
      M7: checked every 6 h)                                                           (M7: versioned folders + current.json)
  S2 recordings ────────manual▶ pick 1-2 downstream CityCat trips ▶ shape included ────▶ /replays/<trip>.json + /replay.html
  OpenStreetMap extract ─manual▶ clip to zone (osmium) ──────▶ tile count, size ────▶ /data/tiles/<yyyy-mm>/brisbane.pmtiles   (V1)
     (every 6 months)          vector tiles (Planetiler/tippecanoe)
                               drop landmark footprints, keep heights
  ELVIS LiDAR DEM ──────manual▶ reproject to web mercator (GDAL) ▶ elevation spot checks ▶ /data/terrain/<yyyy-mm>/terrain.pmtiles (V1)
     (once)                    encode as Terrarium RGB tiles
  Blender (owner) ──────manual▶ export .glb → gltfpack ──────────▶ triangle and size ───▶ /data/landmarks/<name>-<hash>.glb
                               write anchor into manifest         budgets, anchor in zone /data/landmarks/manifest.json
```

"auto" runs in GitHub Actions; "manual" is prepared by hand and published by the same workflow. In M6 everything on GitHub Pages is built and uploaded together by one workflow (§4.8). From M7, published paths carry a version or a content hash, so files never change after publication and can be cached for a year.

### 3.3 Route shapes and stops
Measured on the 2026-11-28 schedule [V]:
- `shapes.txt` holds **1,541,788 points in 2,906 shapes**: 1,342 bus, 1,488 rail, 65 ferry, 11 tram. Every shape is used by at least one trip.
- 2,021 shapes touch the MVP zone.
- Neither `shapes.txt` nor `stop_times.txt` has `shape_dist_traveled`, so distances along a shape must be computed.

**Encoded as polylines, all 2,906 shapes take 5.1 MB, or 0.6 MB gzipped; a typical shape is 1.5 kB.**

**Why a prebuilt file and not the backend:** parsing `shapes.txt` took 5.2 s on a development laptop, using 13 MB of memory at peak. Render's free plan has 0.1 CPU, so the same parse could add tens of seconds to every cold start [A: Phase 0 measures it]. A cold start already takes about 35 s to live data [V]. So a packing script builds the pack instead:
- **M6:** one script (for example `python -m brispulse.tools.build_shape_pack`; the name is a suggestion) downloads the static GTFS and writes all 2,906 shapes to `shapes.json`, with the feed's `Last-Modified` (or `feed_info.txt` version) in a `version` field. It runs inside the single GitHub Pages workflow (§4.8) on every push to `main`, **every 6 hours on a schedule** (added 2026-12-19, after the pack fell behind TransLink's 2 December schedule for 17 days), and on its manual "Run workflow" button, so updating the pack is one click on GitHub.
- **M7:** the same workflow also writes `shapes.json` and `stops.json` under versioned folders, and keeps a `current.json` pointer.

The backend gains one small change: it keeps each trip's `shape_id`, which live-only mode currently drops [V: not in the reference built at start-up]. There are only 2,906 distinct IDs, so they can be stored once and referenced.

**Version check (kept in M6, the safety net for not automating yet):** the backend switches to a new static schedule by itself every 6 hours (`static_check_interval_seconds = 6 * 3600.0` in `backend/brispulse/config.py` [V]), while the M6 pack only changes on a deploy. TransLink republishes about every two weeks, so without a check a new or changed `shape_id` would quietly be missing from the pack, perhaps on the day of an interview. So:
1. The trip endpoint returns `static_version` (§4.5), from the same source `/api/v1/status` already reports.
2. The client compares it with the pack's `version`. On a mismatch, or when the trip's `shape_id` is missing, the vehicle is shown at its reported positions without snapping to the route, the overlay shows a small "route shapes outdated" note, and the console logs a warning.
3. The existing daily `.github/workflows/smoke.yml` gains a step that compares `/api/v1/status` with the published `shapes.json` and fails on a mismatch, so GitHub emails the owner, who then runs the Pages workflow by hand.
4. Each replay file carries its own trip's shape, so replays never break when the feed changes.

### 3.4 Buildings and basemap
- **MVP:** keep OpenFreeMap's tiles. Add a `fill-extrusion` layer that reads `render_height` and `render_min_height` from the `building` layer. Use one light-grey colour with brightness by height, so the city reads as a white-box model. Since 2026-12-22 the ground around it is coloured (blue water, green parks, cream land), from `frontend/src/lib/basemap.ts`.
  - Landmark models sit on top of OpenStreetMap footprints, and **the models cover the footprints themselves** [V: S5]. OpenFreeMap's `building` features carry IDs, but a feature is not always one building: in each z14 tile, every building with the same `render_height`, `render_min_height`, `colour` and `hide_3d` is merged into one multipolygon with one ID (suffix 0), often with hundreds of buildings across the city. Only a building that is a feature of its own (suffix 2; the ID without its last digit is the OpenStreetMap way) can be hidden by ID, and it merges, with a new ID, as soon as another building in its tile gets the same attributes. The layer's only attributes are those four [V].
  - So the manifest's "footprints to hide" list stays empty unless a footprint is a feature of its own, and each landmark is modelled to enclose what stands under it. The Wheel of Brisbane needs a boarding pavilion of about 32 × 30 m around the OSM node, at least 5.5 m tall, covering the 5 m canopies there; nothing stands under Story Bridge's river span, and the apartments at the Kangaroo Point approach touch the deck edge by at most 3 m [V: S5].
  - A filter by area does not work either: MapLibre's `within` expression evaluates only points and lines, not polygons [V: style specification]. V1's own tiles remove the problem by leaving the footprints out.
- **V1:** build our own tiles for the zone, so that:
  - landmark footprints can be removed;
  - trees can be included;
  - missing heights can be filled (first from `building:levels` × 3.2 m, later from LiDAR heights in V2);
  - the tiles can be cached for offline use.
  The output is one PMTiles file read directly by MapLibre through HTTP range requests. GitHub Pages answers range requests [V: a GitHub Pages site returned `206 Partial Content` with `accept-ranges: bytes`]. Its limits: a published site of at most 1 GB and a soft 100 GB of traffic a month [V: GitHub Pages limits page]; Git itself rejects files over 100 MB, so the pipeline keeps every published file under 100 MB. If the tiles fit, they go there; otherwise they go to Cloudflare R2 (free tier 10 GB storage, 10 million reads a month, no egress fees [V: R2 pricing page]) with usage alerts set before the first upload.

### 3.5 Landmarks (manual, Blender)
**Modelling rules** [P], written so they can double as a Blender learning checklist:
- **Units and placement:** metres, with the origin at the landmark's ground anchor point and +Z up in Blender (the glTF exporter converts this to +Y up).
- **Detail:** low-poly, flat shading, one material using a 256 × 256 palette texture or vertex colours, so each model is one draw call.
- **Triangle budgets:** hero landmarks (Story Bridge) ≤ 30,000 triangles; other landmarks ≤ 15,000; vehicles ≤ 2,000.
- **Export:** `.glb`, then gltfpack. File budget after compression: ≤ 300 kB per landmark.

**The manifest entry for each landmark holds:** name, file, anchor longitude/latitude, ground elevation, rotation (degrees from north), scale, the OpenStreetMap footprints to hide, a one-line description for the window-side guide, and, for landmarks that are lines rather than points, an optional `span`: a list of `[lon, lat]` points (for Story Bridge, a point at each end of the main bridge) used by the guide's bridge rule (§4.7). The span coordinates come from OpenStreetMap.

**Landmark order:**
- M6: **Wheel of Brisbane** (the first Blender model, spike S6) and **Story Bridge**. Both sit on the downstream CityCat route, and both are recognisable in low-poly. The Wheel is built: 1,028 triangles, one material, 76 KB uncompressed, placed correctly at South Bank on both phones [V: S6, S3]. Still to add for M6: the boarding pavilion that covers the footprints under it (§3.4). Its 5 meshes share one material, so they are merged into one draw call at load (M6.3). Story Bridge was a stand-in built in code until 2026-12-22; it is now a Blender model written as a script (4,320 triangles, one draw call, 277 KB).
- M7: **The Star Brisbane** (moved from M6: a cluster of buildings with many footprints to hide, less recognisable in low-poly, and the hardest for a first-time modeller), then Victoria Bridge, Brisbane City Hall, South Bank Parklands features, Kangaroo Point cliffs (from terrain plus a model), Queen Street Mall entrance.

### 3.6 Terrain (V1)
1. Download the 1 m DEM tiles that cover the zone from ELVIS, choosing captures more than three years old.
2. Read each tile's coordinate system from its metadata.
3. Reproject to web mercator with GDAL.
4. Encode as Terrarium RGB tiles up to zoom 16, and package them as PMTiles.

**Size, estimated from tile counts:** the MVP zone needs 72 tiles from zoom 8 to 16. At 30-120 kB a tile that is 2-8 MB, which fits GitHub Pages easily. The problem comes in V2: the same zoom over Greater Brisbane (about 45 × 45 km) is about 9,400 tiles, or 0.3-1.1 GB, beyond GitHub Pages. V2 therefore either stops at zoom 14 (about 620 tiles, 20-70 MB, on GitHub Pages) or moves terrain to Cloudflare R2 with usage alerts [P]. Per-tile size is an assumption until the first build [A].

**Risk:** buildings drawn as extrusions on top of terrain may float or sink on slopes. Phase 0 tests one block of Kangaroo Point; if it fails, terrain is drawn only away from buildings (cliffs and river banks).

### 3.7 Coordinate reference rules
- **Everything at runtime is WGS84 longitude/latitude.** GTFS, OpenStreetMap and device GPS are already WGS84.
- **Queensland and Council inputs are reprojected in the pipeline**, never in the browser:
  - GDA2020 (EPSG:7856 or EPSG:7844) is treated as equal to WGS84. In 2026 the two differ by about 0.4 m [A: about 7 cm a year of plate motion since 2020], which does not show in a low-poly city.
  - **GDA94 inputs** (EPSG:28356 or EPSG:4283) are about 2 m off and **must be transformed with the published GDA94→GDA2020 grid**. The pipeline refuses a GDA94 input unless it has been transformed.
- **three.js works in local metres around one origin**: (153.0275, −27.4725), the centre of the MVP zone. Large coordinates in 32-bit floats make models shake, so each model's matrix is built relative to that origin.
- Web mercator stretches distances by about 1.13 at Brisbane's latitude. MapLibre's conversion from metres to mercator units handles this; models must never be scaled by hand. The one exception is the followed vehicle, which is drawn at least 90 px long so that it can be found on a phone (owner's choice, 2026-12-22).

### 3.8 Refresh cadence
| What | When | How |
| --- | --- | --- |
| Shapes (M6) | Every 6 hours, on every deploy, or by hand when the daily smoke check reports a version mismatch | The Pages workflow (§4.8), scheduled |
| Shapes and stops (M7) | Every TransLink republish | Automatic, checked every 6 h |
| OpenStreetMap tiles (V1) | January and July | Workflow started by hand; the diff is reviewed before publishing |
| Terrain | Once; again only if a better free capture appears | By hand |
| Landmarks | When the real landmark changes | In Blender: by the owner, or for Story Bridge by changing and running `landmarks/tools/story_bridge.py` |

## 4. Core system architecture

### 4.1 Components

```mermaid
flowchart LR
  subgraph Device["Phone browser (Safari tab in M6; installable PWA from M7)"]
    UI["UI overlay (React)<br/>next stop · ETA range bar · state label<br/>on-time track bar · guide card · banners"]
    TP["Trip progress<br/>stops remaining · destination alert"]
    LG["Landmark guide<br/>left / right / ahead / overhead"]
    POS["Positioning<br/>along-track estimator · dead reckoning<br/>(device GPS: V1, optional)"]
    CAM["Camera rig<br/>third-person follow · smoothing"]
    SCN["Scene<br/>MapLibre extrusions + three.js layer<br/>landmarks · followed vehicle"]
    DC["Data source<br/>live: polling · retry · last snapshot<br/>replay: recorded file"]
    SW["Service worker (M7)<br/>Cache API: shell, packs, models, tiles"]
  end
  subgraph Render["Render free plan"]
    API["FastAPI live-only<br/>/trips/{id} (extended)"]
    COL["Collector<br/>GTFS-RT every 30-120 s + schedule in memory"]
  end
  subgraph Pages["GitHub Pages (one workflow)"]
    PACK["shapes.json · landmarks manifest + .glb<br/>replay.html + replays/*.json<br/>(M7: stops.json · V1: pmtiles, terrain)"]
  end
  TL["TransLink feeds"] --> COL --> API
  DC <-->|"every 10-15 s"| API
  SW <--> PACK
  DC --> POS
  SW --> POS
  POS --> TP --> UI
  POS --> LG --> UI
  POS --> CAM --> SCN
  POS --> SCN
  UI -->|"rider choices"| TP
  OFM["OpenFreeMap tiles (MVP)"] --> SCN
```

### 4.2 Module responsibilities
| Module | Input | Output | Notes |
| --- | --- | --- | --- |
| Data source | Trip ID, or a replay file | The trip's state every 10-15 s, through one interface with two implementations: **live** (polls the trip endpoint, keeps the last good snapshot) and **replay** (plays a recorded file at 1× or 4×) | Never shows a stored snapshot as live. The live source backs off while the service wakes up (existing "waking up" state). The replay source is also what the S2 estimator tests use |
| Positioning | Shape polyline, the trip's state, clock | Position along the route in metres (`s`), on-time position (`s_ghost`), speed, data state, confidence | Pure TypeScript with no rendering, so it can be tested by replaying recorded data |
| Trip progress | Position, upcoming stops with predictions, destination | Stops remaining, arrival time and range, delay for the on-time track bar, alert events | Alerts fire once per threshold |
| Landmark guide | Position, direction of travel, manifest | Card events: left, right, ahead, overhead | Rules in §4.7 |
| Camera rig | Position and direction of travel | Camera centre, bearing, pitch, zoom for each frame | Critically damped spring, so there is no snapping; a shaky camera ruins a video |
| Scene | Camera, position, manifest | Pixels | Owns the three.js layer and model loading. M6: fixed daytime light, quality tiers High and 2D only. Since 2026-12-22 it follows the app's theme |
| UI overlay | Trip progress, data state, guide events | React components | Uses the existing five states: loading, empty, stale, unavailable, error. Shows **REPLAY · recorded &lt;date&gt;** (and **4×** when sped up) whenever the replay source is in use |
| Service worker (M7) | Requests | Cached responses | §5.3 |

### 4.3 Loops in sequence

```text
every 10-15 s (data loop)                      every frame (render loop)
─────────────────────────                      ─────────────────────────
DataSource ── GET /trips/{id} ──▶ API          t = now
  (or the next sample of a replay file)        s, s_ghost, v, state = Positioning.at(t)
   │ vehicle position + time, predictions      CameraRig.follow(point(s), look bearing)*
   ▼                                           LandmarkGuide.update(s, tangent)
Positioning.correct(observation)               Scene: move vehicle to s
   │ project position onto the shape           (M7: sun from Brisbane time)
   │ blend the correction over 2 s             Scene: draw MapLibre + three.js layer
   ▼
TripProgress.update() ──▶ UI (next stop, ETA range bar, LIVE/ESTIMATED/STALE, track bar, banners)
```

\* The look bearing is `tangent(s + 40 m)` for a bus and, for a ferry, the chord from `point(s − 200 m)` to `point(s + 300 m)`: ferry shapes dip into each pontoon, and the tangent turned the camera into the city-side towers at a stop (changed 2026-12-20, see the roadmap).

### 4.4 Position estimator
**State:** distance along the shape `s` (metres), speed `v` (m/s), time of the last observation, data state.

These rules were tested by replaying an hour of real feed data in spike S2, which changed rules 1 and 3 and added rule 0; the TypeScript prototype and its tests are in draft PR #8 [V: S2].

**On each reported position:**
0. **Ignore reports far from the route:** more than 150 m from the shape for a bus, 250 m for a ferry. TransLink attaches a vehicle to its next trip while it is still driving there or waiting at a layover (3 of 7 recorded buses, up to 3.6 km off the route). Until a report lands on the route, the vehicle is placed from the predictions alone.
1. Project the position onto the shape and take the nearest point at or ahead of the **previous report's** `s` (not the current estimate, which would lock in any overshoot of the estimate). This rejects jumps backwards caused by GPS noise. A jump of more than 300 m backwards resets the state instead.
2. Blend the displayed position to the new value over 2 s rather than jumping. If a report lands behind the shown position, the shown position holds until the estimate catches up; it never moves backwards on screen.
3. Anchor the report at its own timestamp, not at the time it was fetched.

**Between reports (dead reckoning):**
- `s` advances toward the next stop's **predicted** arrival time. On the first leg after a report, the speed is the mean of that "arrive as predicted" speed and the speed observed between the last two reports; this took the CityCat p90 error from 131 m to 90 m, because CityCats on open reaches arrive earlier than predicted [V: S2]. If the predicted arrival has already passed, the scheduled segment speed is used. Each stop's position on the shape comes from projecting its coordinates onto the shape once per trip.
- While a stop's predicted dwell time has not passed, `s` is held at that stop.
- Dead reckoning alone never moves `s` past the next stop before its predicted arrival time.
- **Reports win over predictions:** vehicles sometimes reach a stop 15-30 s earlier than predicted. When a new reported position projects beyond the next stop, `s` follows the report (with the usual 2 s blend) and the stop counts as passed. Otherwise the vehicle would wait at the stop on screen and then jump.

TransLink's vehicle positions carry no speed or bearing [V], which is why the speed comes from predictions.

**Data states** (thresholds reuse the 90-second "live" limit already in BrisPulse [V]):
| State | Condition | How it is shown |
| --- | --- | --- |
| Live | Last vehicle report ≤ 90 s old | Large green **LIVE** label; solid vehicle |
| Estimated | Report older than 90 s, or the network is down (tunnels), and predictions are less than 10 minutes old | Large amber **ESTIMATED** label; vehicle translucent but still moving; ETA range bar widened by 30 s for each minute since the last report |
| Stale | No report or prediction in the last 10 minutes | Large grey **STALE** label; vehicle stops at its last estimated position; message asks the rider to check outside |

The states must read in a compressed video on a phone, so they never rely on a thin dashed outline or small text alone.

**On-time position (`s_ghost`):** the same estimator run with every predicted time shifted back by the trip's current delay at the next stop. It shows where the vehicle would be if it were on time, without needing `stop_times.txt`. It drives the on-time track bar (§1.5). TripUpdates drop a stop once it is passed, so when a vehicle runs early (its on-time position is behind it), the estimator needs the scheduled time of at least the stop just passed (§4.5) [V: S2].

### 4.5 Backend changes
1. **Keep `shape_id` for each trip** in the live-only reference. Measured in S1: +7.5 MiB, and start-up 2.8-3.2 s faster on 0.1 CPU because the `trips.txt` loop is rewritten with `csv.reader` [V: S1, draft PR #7, folded into M6.1].
2. **Extend the existing `GET /api/v1/trips/{trip_id}`** rather than adding a new endpoint. It already returns each upcoming stop's predicted times and delays (`TripDetail.realtime.stops[]`, built from `StopPredictionOut` in `backend/brispulse/api/schemas.py` [V]), stop coordinates are already in memory (`StopInfo(name, lat, lon)` in `backend/brispulse/realtime/reference.py` [V]), and the front end already polls every 15 s (`LIVE_MS = 15_000` in `frontend/src/api/hooks.ts` [V]). M6 adds four fields, each nullable, without changing existing ones:
   - `vehicle`: latest position, `reported_at` and whether it is fresh;
   - `lat` and `lon` on each stop, and the scheduled time of each stop **including the stop just passed** (for the on-time position when a vehicle runs early, §4.4);
   - `shape_id`;
   - `static_version` (§3.3 version check).
   The existing trip panel is unaffected. **This replaces polling the full vehicle list** (695 kB raw, 98 kB gzipped [V]), which over a 30-minute ride at 15 s would cost about 12 MB. The response size is measured once built [A: expected a few kB].
3. **Content Security Policy:** `backend/brispulse/security.py` currently allows `connect-src 'self' https://tiles.openfreemap.org` only [V], so the Ride view on `onrender.com` could not fetch `shapes.json` or landmark `.glb` files from GitHub Pages. M6 adds `https://<owner>.github.io` to `connect-src` (and to `img-src` if a landmark has a separate texture) and updates the exact match in `backend/tests/test_security.py` line 48 [V]. GitHub Pages is expected to send `Access-Control-Allow-Origin: *`, so no CORS change is needed [A: confirm in the browser's network panel on day one].
4. **M7:** `GET /api/v1/stops/{stop_id}/arrivals`, returning the trips predicted to call at a stop in the next 60 minutes, for "Near me".

All changes follow the existing rules: `null` never `0`, freshness in `meta`, `Cache-Control: max-age=10`, and TypeScript types generated from OpenAPI.

### 4.6 Privacy and device behaviour
- **Location stays on the device (M7).** "Near me" reads the position once, finds stops in the downloaded stop list, and sends only the chosen stop ID.
- **Screen stays on** during a ride through the Screen Wake Lock API. In M6 the Ride view runs in a Safari tab, where Wake Lock has worked since Safari 16.4. In home-screen web apps it did not work until Safari 18.4 fixed that (WebKit bug 254545) [V: Safari 18.4 release notes], which matters from M7, when the app becomes installable; both test iPhones must run iOS 18.4 or later by then. The lock is released whenever the page is hidden (screen locked, app switched), so the app requests it again on every `visibilitychange` to visible. **Verified in a Safari tab on both phones** (iOS 26.6.1 and 27.2): re-acquired 3 times out of 3 within 20-70 ms of returning, no failures, and Safari did not run the page at all while it was hidden (14-186 s), so the estimator must re-synchronise on return [V: S4]. A related WebKit report says re-acquiring after returning from the home screen failed in home-screen apps, which M7's home-screen test checks.
- **Alerts work only while the app is in the foreground.** iOS suspends a web page when the screen locks, and Safari has no vibration API [A]. Web Push could wake the phone, but it would need the server awake and sending, which conflicts with the free plan. So background alerts are **not promised** (owner decision, §8), and the app says so when the rider sets a destination. M6 shows banners only; a sound comes in M7.

### 4.7 Window-side guide rules (M6)
- **Point landmarks** (the Wheel of Brisbane): the relative bearing is computed from the direction of travel, `tangent(s + 40 m)` (also the bus camera's look direction), and the bearing from the vehicle to the landmark. The card appears when the landmark is within 400 m and its relative bearing is 30°-150° (right) or 210°-330° (left); the sign of the cross product decides the side. **The card stays for 8 seconds with its side locked**, so it does not flip on a bend. While the card is up the follow camera turns towards the landmark (at most 75°), so the landmark shows on the card's side of the screen (added 2026-12-21: on an upright phone the camera sees only about ±10.5° across, and the Wheel was off screen for most of its card). **The card is a heads-up** (owner's rule, 2026-12-21): it shows for at least 3 s, then goes once the landmark is on screen in 3D, while the camera keeps framing it.
- **Line landmarks** (Story Bridge), using the manifest's `span`: once per trip, the route shape is intersected with the span to find the crossing point's distance along the route, `s_cross`. Each frame then only compares numbers:
  - `60 m < s_cross − s ≤ 400 m`: "Story Bridge · ahead";
  - `|s − s_cross| ≤ 60 m`: "Story Bridge · overhead" (measured 19-27 s at 4.4-6.2 m/s under the bridge: long enough for a screenshot and for screen-share lag) [V: S2];
  - `s − s_cross > 60 m`: no card.
  If the route never crosses the span, the nearest point of the span is treated as a point landmark.
- The card's text is the manifest's one-line description.
- **Geography check:** downstream, a CityCat passes South Bank with the Wheel on its right, rounds Gardens Point, runs north along Kangaroo Point and passes under Story Bridge; upstream the Wheel is on the left. The side is computed, never scripted: if a recording shows the wrong side, it is a bug to fix, not a shot to cut.
- **Tests:** the Wheel on both directions of travel (downstream must be right, upstream must be left); a synthetic route crossing the span at right angles (overhead within `s_cross ± 60 m`, ahead at `s_cross − 200 m`, no card at `s_cross + 100 m`); a parallel route never shows overhead; on a bend where the relative bearing jitters around 30°, the side does not flip within 8 seconds.

### 4.8 Replay page and GitHub Pages deployment (M6)
**Why:** when the free Render service is asleep, an interviewer opening `brispulse.onrender.com` waits 23 s for a first answer and 35 s for live data [V], and the ferry being demonstrated may be sitting at a terminal. The whole web app is served by the Render container (one Docker web service in `render.yaml`; `web_dir` in `backend/brispulse/config.py` [V]), and the app waits for `/api/v1/status` before showing most views, so a replay inside the main app would still wait for Render.

**What:** a second Vite entry, `frontend/replay.html` → `src/replay-main.tsx`, mounts only the Ride view with the replay data source. It does not import `App.tsx` and calls no `/api/v1` endpoint, so it needs no backend change. It is built with `base: "/brispulse/"` and served at `https://<owner>.github.io/brispulse/replay.html?trip=<id>`. Map tiles come from OpenFreeMap and everything else from GitHub Pages, all static hosts that never sleep. It has a 1× / 4× speed control, and shows **REPLAY · recorded &lt;date&gt;** at all times (plus **4×** when sped up).

**Recordings:** 1-2 downstream CityCat trips picked from S2's recordings, each with its vehicle reports, predictions and its own shape, as static JSON (about 100 KB per CityCat trip-hour [V: S2]). Candidates from S2: trip 39405762 (the cleanest Wheel → Story Bridge run, 17.7 min) and 39405788 (Wheel → bridge in 18.1 min, plus a real 265 s feed gap later in the trip). Recordings are made on a machine that cannot sleep: S2 lost 7 minutes to a closed lid. At least one includes a real gap in the data of 2 minutes or more, so the LIVE → ESTIMATED change can be shown without faking it.

**One writer for GitHub Pages:** everything published to Pages (the Replay page and recordings, `shapes.json`, the landmark models and manifest) is built and uploaded together by **one workflow run**. A partial upload would wipe the rest: `actions/deploy-pages` publishes only the artifact of that run, and branch-pushing actions replace the branch by default. So:
- a new `.github/workflows/pages.yml` runs on `push` to `main` and on `workflow_dispatch`;
- its steps: check out → install Python and the backend → run the shape packing script into `dist-pages/` → `npm ci` and the replay build into `dist-pages/` → copy `landmarks/` and `replays/` from the repository → `actions/upload-pages-artifact` (path `dist-pages`) → `actions/deploy-pages`;
- the repository's Pages source is set to **GitHub Actions**, with no `gh-pages` branch, so there is no second writer;
- data is regenerated on each deploy and never committed, so it does not clutter the code history (which is why a separate data repository is not needed yet);
- the same workflow runs every 6 hours on a schedule, one run an hour before the daily smoke check, so the pack follows TransLink's schedule without a manual step; the smoke check reports it if it ever falls behind.

## 5. Performance budget and optimisation

### 5.1 Budgets [P]
| Item | iPhone 18 Pro | iPhone 13 Pro | Notes |
| --- | --- | --- | --- |
| Frame rate during a ride | 60 fps | ≥ 30 fps sustained over 30 min | Measured after 10 min, when the phone is warm |
| Draw calls added by three.js | ≤ 40 | ≤ 40 | One per landmark, one per vehicle type (instanced), one per tree species (instanced) |
| Triangles drawn by three.js | ≤ 300,000 | ≤ 150,000 | Landmarks plus vehicles plus trees near the camera |
| Tab memory (Safari Web Inspector) | ≤ 300 MB | ≤ 250 MB | iOS can close a tab at around 500 MB [A: community reports] |
| JavaScript, gzipped | ≤ 600 kB in total | same | Today: 91 kB app + 292 kB map [V]. three.js adds roughly 150 kB [A], loaded only by Ride |
| First Ride visit, data | ≤ 3 MB | same | Shapes pack 0.6 MB [V] + two M6 landmarks ≤ 600 kB; M7 adds the stop pack (217 kB gzipped [V]) |
| 30-minute ride, data (later visits) | ≤ 10 MB | same | Mostly map tiles; the trip's live state is ≤ 5 kB per 15 s |
| Battery, 30-minute ride, screen on | ≤ 10 % | ≤ 12 % | Measured with Low Power Mode off |

**What gates M6:** only the iPhone 13 Pro frame rate on a 30-minute replay (≥ 30 fps after 10 minutes warm), with a smoke test on the iPhone 18 Pro. Draw calls, triangles, memory, JavaScript size, data and battery are measured once and written in the roadmap; they guide M7 but do not hold up M6.

**Measured in S3** (10-minute run along the river, OpenFreeMap extrusions with up to 16,504 building parts on screen, the Wheel and a 20,000-triangle test model): iPhone 13 Pro median 60.0, minimum 58.9 fps, 1 frame over 50 ms in 35,939; iPhone 18 Pro median 60.0, minimum 58.9 fps. Safari caps pages at 60 fps, so both phones sat at the cap [V: S3]. Over a 30-minute warm run the iPhone 13 Pro held median 60.0, minimum 59.6 fps (10-s samples), with 1 frame over 50 ms in 107,865 and no thermal slowdown, so the M6 frame-rate budget is met with a wide margin [V: S3].

### 5.2 Level of detail and streaming
- **Buildings:** MapLibre's vector tiles already reduce detail by zoom. Extrusions are drawn only from zoom 14. The follow camera stays between zoom 15.5 and 17.5.
- **Landmarks:** in M6 the two landmarks (at most about 600 kB together) stay loaded for the whole ride; the 3.2 × 2.9 km zone is too small for distance loading to matter. **From M8**, when the zone grows: loaded within 2 km of the camera and unloaded beyond 4 km (the gap prevents loading and unloading repeatedly at the boundary), with two levels of detail: full detail within 800 m, and a version with about a quarter of the triangles beyond that (Blender's Decimate modifier or `gltf-transform simplify` makes it in minutes; the loader is the real work).
- **Trees (M7):** one low-poly mesh per species (≤ 150 triangles), drawn as instances, only within 600 m of the camera, at most 2,000 at once.
- **Vehicles:** only the followed vehicle is a 3D model. Other vehicles stay as the existing 2D circles.
- **Warm-up:** each model is drawn once off screen at load. On both phones the only long frame in a 10-minute run (196-203 ms) came when the 20,000-triangle test model first appeared, which is the cost of its first upload to the GPU [V: S3].
- **Corridor prefetch (V1, own tiles only):** when a trip is chosen, the service worker downloads the tiles covering a 300 m band along the remaining route at the follow zoom levels, so they are available in tunnels. This reads **only our own PMTiles**, never OpenFreeMap. OpenFreeMap's terms forbid collecting data "in automated ways". Their one exception is a download the user starts, of at most 3,000 tiles and 50 MB, with at most 4 parallel requests and a User-Agent naming the app [V: OpenFreeMap terms, updated 2026-11-24]. A web app cannot meet it, because browsers do not let a page set its own User-Agent. **In the MVP, OpenFreeMap tiles are cached only as the rider views them**, through the browser and service worker cache; nothing is fetched ahead.

### 5.3 Caching
M6 relies on the browser's normal HTTP cache. The service worker and the strategies below arrive with the installable app in M7.

| What | Strategy | Invalidated by |
| --- | --- | --- |
| App shell (HTML, JS, CSS) | Precached at install | New build hash |
| `shapes.json`, `stops.json` | Cache first | New `static_version` folder |
| Landmark `.glb` files and manifest | Cache first, immutable | Content hash in the file name |
| Map tiles | Stale while revalidate; corridor prefetch during a ride | Tile version in the URL (V1) |
| Trip live state | Network first, 4 s timeout, then the last snapshot **marked Stale** | Every request |

**Storage budget:** ≤ 200 MB for the site. Safari removes stored data of sites not used for 7 days unless they run as home-screen apps, where the count follows actual use of the app [V: WebKit storage policy]. So the app asks riders to add it to the home screen.

### 5.4 Quality tiers
The app measures the average frame time over 5 seconds and drops one tier when it is over budget. It never raises the tier during a ride, to avoid flicker. **M6 has only High and 2D** (2D is also the fallback when WebGL fails or OpenFreeMap is down); Medium and Low arrive in M7, when trees and terrain give them something to turn off.

| Tier | What changes |
| --- | --- |
| High | Everything on, frame rate uncapped |
| Medium (M7) | Trees off; from M8, landmarks also use the reduced model at every distance |
| Low (M7) | Frame rate capped at 30 fps; buildings flat-shaded with no extrusion lighting |
| 2D | No three.js. The existing 2D map with the vehicle followed |

### 5.5 How it is measured
- Safari Web Inspector timelines on both iPhones.
- A development-only on-screen readout of frame time, draw calls, triangles and memory.
- A 30-minute replayed ride, so that every run of the test is the same. Results go into the roadmap like the earlier M2-M5 measurements.

## 6. Phased roadmap

No calendar dates: the owner builds at his own pace. Sizes are relative (S, M, L); the person-day figures below are rough estimates from the plan's content, not measurements [A]. The Blender work is the least certain; after S6, recalibrate the Story Bridge estimate from the real time spent on the Wheel.

### Phase 0 — Spikes. Go/no-go before M6 (about 6-10 person-days) — **done 2026-11-29: GO**
All six passed, S5 only with its fallback and S2 with changes to the estimator; this plan was corrected from the results the same day. The numbers are in the roadmap.
| Spike | Question | Go if |
| --- | --- | --- |
| S1 Shapes on the server | What does keeping `shape_id` per trip cost on Render (memory and wake time)? | ≤ 30 MB extra and ≤ 3 s extra wake time |
| S2 Estimator replay | Record 60 minutes of vehicle positions and predictions for 10 trips (bus and ferry, **including downstream CityCat trips past South Bank and under Story Bridge**), then replay them. The recordings also become the Replay page's files | Meets the §1.6 position targets, or the targets are reset with the owner. Also measures CityCat speed and delays, which decide the 3D ghost (§1.5) |
| S3 3D layer on the phones | One test landmark (20,000 triangles) and 4,916 extrusions in the MVP zone, measured on both iPhones | iPhone 13 Pro holds ≥ 30 fps for 10 minutes |
| S4 Wake Lock in a Safari tab | Wake Lock in a normal Safari tab, re-acquired after locking and unlocking the screen and after switching apps. The home-screen install and 7-day storage tests move to M7 with the PWA | Wake Lock holds for a 30-minute replay and comes back after each interruption |
| S5 Footprints under landmarks | Hide the Wheel of Brisbane ticket office footprint with an ID filter (IDs confirmed present, §3.4), and check whether any footprint shows under Story Bridge | No footprint shows through either model; otherwise the model's base is widened to cover it |
| S6 Blender first model | The owner models the Wheel of Brisbane following §3.5 (the tutoring starts here) | Under budget, and placed correctly on the map |

### M6 — MVP: a CityCat vertical slice (L; about 19-30 person-days)
Like a game studio's vertical slice: one river route built close to finished quality, so a busy viewer believes the rest can be built. The followed ride is a downstream CityCat from South Bank, past the Wheel of Brisbane, along Kangaroo Point and under Story Bridge.

**Scope:**
- Ride entries on the existing screens: a **Ride** button in the map's vehicle details ("watch live") and on the Routes view's running trips ("by route") (§1.3).
- Position estimator (§4.4) with the three data states and a data-source interface for live and replay.
- Camera rig with a critically damped spring, zoom 15.5-17.5.
- Scene: low-poly OpenFreeMap extrusions, a three.js custom layer, two landmarks (Wheel of Brisbane, Story Bridge) and one vehicle model (≤ 2,000 triangles), in fixed daytime light.
- Overlay: next stop and stops remaining; ETA with a range bar that widens with uncertainty; large LIVE / ESTIMATED / STALE label with vehicle transparency; the on-time track bar; destination stop and foreground banners.
- Window-side guide with the point and bridge rules (§4.7).
- Wake Lock in the Safari tab, re-requested on every return to the page.
- Replay page on GitHub Pages with 1× / 4× playback (§4.8).
- Backend: the extended trip endpoint with `shape_id` and `static_version`, and the Content Security Policy change (§4.5).
- Shape pack built by the single Pages workflow, with the version check and the daily smoke step (§3.3).
- Buses use the same code and work, but only the CityCat ride decides when M6 is done.
- Tests: estimator replay; window-side rules (§4.7); the new endpoint fields, including `null` never `0`; the fallback on a version mismatch; alert thresholds.

**Done when:**
- S2's replay meets the §1.6 position targets (median ≤ 40 m, 90th percentile ≤ 120 m), or the targets are reset with the owner.
- iPhone 13 Pro holds ≥ 30 fps over a 30-minute replay after 10 minutes warm (Safari Web Inspector); iPhone 18 Pro passes a smoke test.
- One real downstream CityCat ride runs end to end without errors, and its recording is usable for the LinkedIn video.
- With the network off for at least 2 minutes, the vehicle keeps moving and shows ESTIMATED (tested once in a replay gap and once in airplane mode).
- The Wheel card says right downstream and left upstream; the Story Bridge card says ahead, then overhead within `s_cross ± 60 m`, then disappears; all §4.7 tests pass and the real ride's recording is checked by eye once.
- With Render asleep (idle more than 15 minutes), `https://<owner>.github.io/brispulse/replay.html?trip=citycat-1` starts playing within 10 s, with no request to `onrender.com` in the network panel.
- With the pack's `version` set to an old value, the overlay shows "route shapes outdated", the vehicle still shows at its reported positions, and the daily smoke check fails.
- After two pushes to `main` in a row, `shapes.json`, `landmarks/manifest.json` and `replay.html` all still answer 200 on GitHub Pages.
- Ride on the main app shows no Content Security Policy errors in the console; `shapes.json` and the `.glb` files load with 200; `backend/tests/test_security.py` is updated and passes.
- The README opens with the demo video, the Replay link and three measured numbers (position error, iPhone 13 Pro frame rate, the 26-56 s report lag against the 90 s limit).

**Sub-milestones: one pull request each.** M6 is built in five vertical steps, never in one go. Each step ends with its tests passing, a commit and a pull request, and the next step starts in a fresh session that reads this plan as its specification. Each step can be demonstrated on its own.

| Step | Contents | Done when | Estimate (person-days) [A] |
| --- | --- | --- | --- |
| **M6.1 Backend and data pipeline** | Keep `shape_id` per trip (fold in S1's change, draft PR #7); extend `GET /api/v1/trips/{trip_id}` with `vehicle`, stop `lat`/`lon`, `shape_id` and `static_version` (§4.5); widen the Content Security Policy for GitHub Pages and update `backend/tests/test_security.py`; the shape packing script; the single `.github/workflows/pages.yml` (§4.8); the version step in `smoke.yml` (§3.3) | Backend tests and OpenAPI types updated, `null` never `0` for the new fields; `shapes.json` answers 200 on GitHub Pages after two pushes in a row; the smoke check fails when the pack's version is set to an old value | 3-4 |
| **M6.2 Pure logic** | Built from S2's TypeScript prototype and its tests (draft PR #8), with S2's recordings as replay data: the data-source interface with live and replay implementations (§4.2); the position estimator with `s`, `s_ghost` and the three data states (§4.4); trip progress; the window-side guide logic (§4.7). TypeScript with no rendering | The estimator replay on S2's recordings meets the §1.6 position targets (or the targets are reset with the owner); all §4.7 guide tests and the alert-threshold tests pass | 4-6 |
| **M6.3 3D scene** | MapLibre extrusions and the three.js custom layer; the camera rig; the **Ride** buttons in the map's vehicle details and the Routes view (§1.3); the vehicle model; the Wheel of Brisbane from S6, with its footprint hidden (S5) | A followed CityCat moves smoothly through the zone on a replay; iPhone 13 Pro holds ≥ 30 fps for 10 minutes; no footprint shows through the Wheel | 3-5 |
| **M6.4 Overlay and second landmark** | Large LIVE / ESTIMATED / STALE label with vehicle transparency; ETA range bar; on-time track bar; destination stop and banners; window-side card; the Story Bridge model and its manifest `span`. Fixed daytime light, colours from the art style board's day palette | On a replay the Wheel card says right downstream and left upstream, and the bridge card goes ahead → overhead → gone; the states read clearly in a screen recording on a phone | 6-11 (Story Bridge is the least certain part) |
| **M6.5 Replay page and real ride** | The `replay.html` entry with 1× / 4× playback and the REPLAY label (§4.8); Wake Lock in the Safari tab; measurements; one real downstream CityCat ride; the demo video; the README | Every remaining M6 "Done when" item above is met; measurements are written in the roadmap | 3-4 |

**Phase 0 plus M6: about 25-40 person-days** (about 5-8 weeks full time, or 8-13 weeks at three days a week). The review estimated this at roughly 35-50 % less work than the original M6, a comparison from the same estimates rather than an independent baseline.

**Phase 0 order:** S1, S5 and S2 are code-only and can run one after another, each in its own session on its own experiment branch. S3 and S4 need a prototype that the owner then measures on both iPhones. S6 (the Wheel in Blender) takes the longest and is the hardest to estimate, so it starts alongside S1 rather than after the others. The results of all six go into the roadmap as a Go/No-Go checkpoint, and this plan is corrected there before M6.1 starts.

**Demo (LinkedIn, about 50 s, vertical, captions burned in so it works muted).** Source: the Replay page on the iPhone 13 Pro, or a real downstream ride, recorded through QuickTime Player's movie recording with the iPhone as the camera. Every cut shows the skipped time in a corner label.

| Seconds | Picture | Caption |
| --- | --- | --- |
| 0-4 | Downstream CityCat along South Bank; the Wheel appears ahead right; card "Wheel of Brisbane · on your right" | "Riding a real Brisbane CityCat, in 3D. It tells you which window to look out of" |
| 4-12 | Track bar: the solid dot behind the hollow dot, `+2 min` | "Hollow dot = where it should be. It's 2 min late" |
| 12-17 | Signal lost: the label still says LIVE (the last report is seconds old); the ETA range bar is narrow | "Signal lost…" |
| 17-24 | Cut, corner label "+2 min, no signal": ESTIMATED in amber, the vehicle translucent but moving, the range bar visibly wider (about 60 s wider after 2 minutes), in the same position as before so the two can be compared | "…2 minutes later: it keeps going, and admits it's guessing" |
| 24-34 | Cut, corner label "+6 min": along Kangaroo Point, card "Story Bridge · ahead", then under the bridge, "overhead" | "Story Bridge: overhead" |
| 34-41 | Banner "Your stop is next" | "Never miss your stop" |
| 41-50 | Camera pulls back to the existing live 2D network map | "React + MapLibre + three.js + FastAPI · US$0/month · real TransLink data" |

The signal-loss section has to be cut: a vehicle becomes ESTIMATED only after 90 s without a report, and the range grows by 30 s a minute, so 12 continuous seconds would show nothing. Its footage must be a real gap (a replay gap of 2 minutes or more, or airplane mode on a real ride), never faked. The two Wheel-to-bridge landmarks are about 3 km apart, an estimated 8-12 minutes by CityCat [A: from S2], hence the second cut.

**Live interview (about 3 minutes):** (1) open the Replay link on GitHub Pages, which plays at once without Render, and run the flow above with the signal-loss section at 4× instead of a cut; (2) switch to the live app on `brispulse.onrender.com`, opened 2 minutes beforehand to wake it, to show the data is real; (3) show the estimator replay results and the three numbers; a question about feed updates leads to the version check. Mirror the iPhone or set the desktop browser to phone size, and pause 3 seconds on each state change so screen-share lag does not hide it.

| Risk | Mitigation |
| --- | --- |
| Vehicle reports lag 18-56 s (median 26 s), change about every 30 s per vehicle, and some are hours old [V: S2] | Estimator treats reports older than 90 s as not live; data states shown to the rider |
| Vehicles attached to their next trip while still driving there or at a layover | Reports more than 150 m (bus) or 250 m (ferry) from the route are ignored (§4.4) |
| Trips without a live vehicle (about one in ten in the M2.5 measurement [V]) | Follow on predictions alone in the Estimated state, and say so |
| Cold start of the free host (23 s to first answer, 35 s to live data [V]) | The Replay page never touches Render; the live app shows the existing waking-up state |
| The shape pack falls behind TransLink's schedule | Version check, overlay note, daily smoke failure, replays carry their own shape (§3.3) |
| A partial GitHub Pages deploy wipes other files | One workflow builds and uploads everything (§4.8); checked by two pushes in a row |
| Ferries and buses share one estimator, but ferries stop for longer at terminals | Hold rule at stops uses the predicted departure time, not a fixed dwell |
| Safari suspends the page when the screen locks | Wake Lock, requested again on every return to the page, plus re-synchronise the estimator from the newest data the moment the page is visible again |
| OpenFreeMap is a free service that may stop "at any time without notice" [V: its terms] | The 2D fallback keeps working; V1's own tiles remove the dependency |

**Moved out of M6, and why:**

| Item | Moved to | Why |
| --- | --- | --- |
| "Near me" with the on-device stop list, and `/stops/{id}/arrivals` | M7 | A remote viewer has no stops nearby; about 3-5 person-days |
| A new `/trips/{id}/live` endpoint | Not built | The existing trip endpoint is extended instead (§4.5) |
| Installable PWA, offline app shell, home-screen and 7-day storage tests | M7 | Not visible in a demo; Wake Lock already works in a Safari tab; about 2-4 person-days |
| Quality tiers Medium and Low | M7 | M6 has no trees or terrain to turn off; about 2-3 person-days |
| Landmark levels of detail and 2 km / 4 km loading | M8 | Not needed in a 3.2 × 2.9 km zone with two landmarks |
| Battery, memory and data as gates | Recorded only | Interviewers do not ask; arrival error mostly reflects TransLink's predictions |
| 6-hourly automatic pipeline, versioned folders, `current.json` | M7 | One deploy workflow plus the version check is enough for now |
| Sun synced to Brisbane time | M7 | Dark night footage compresses badly and hurts the demo; about 1-2 person-days |
| Alert sound and arrival summary | M7 | Silent video cannot play a sound; a 60-second clip never reaches the arrival |
| The Star Brisbane | M7 | Least recognisable in low-poly, most footprints, hardest first model; about 4-8 person-days |
| Bus tuning and bus as a gate | M7, with trains | Buses among CBD buildings need extra camera work; the CityCat route has both landmarks and an open view |
| 3D ghost vehicle | Not built | S2 measured it overlapping the vehicle, hidden under the overlay or under 5 px most of the time (§1.5); the track bar replaces it |
| Window-side guide | Moved **into** M6 from M7 | The strongest silent-video feature, and its landmarks were already in M6 |

### M7 — V1: Brisbane character and offline (L)
**Scope:**
- **Moved from M6:** installable PWA (manifest, Workbox service worker, the caching in §5.3, home-screen install and 7-day storage tests on iOS 18.4 or later); "Near me" with the on-device stop list and `/stops/{id}/arrivals`; sun and lighting synced to Brisbane time; alert sound and arrival summary; quality tiers Medium and Low; the 6-hourly automatic shape and stop pipeline; The Star Brisbane; bus tuning, with buses joining the done criteria.
- Own vector tiles for the zone: landmark footprints removed, trees, heights filled from levels.
- Terrain from the LiDAR DEM (Kangaroo Point cliffs, river banks).
- Corridor prefetch for tunnels, from our own tiles only (§5.2).
- Five more landmarks.
- Decorative weather (rain on the overlay, cloudier sky), with no weather data source.
- Trains added.
- Optional on-device GPS check that the rider is really on the followed vehicle.

**Done when:** a 30-minute ride through an underground section uses no network for map data; the installed app keeps its packs after 7 days of normal use; a bus ride and a train ride pass the same checks as M6's CityCat ride; the §5 budgets still hold with trees and terrain on.

| Risk | Mitigation |
| --- | --- |
| Tiles too big for GitHub Pages | Cloudflare R2 with usage alerts set first; or tighten the zone and maximum zoom |
| Extrusions float or sink on terrain | Terrain only where there are no buildings, as tested in Phase 0 |
| OpenStreetMap misses trees in some parks | Add them by hand in a small GeoJSON file |
| No cost cap on R2 | Usage alerts plus a monthly check in the roadmap; files are small, and the free tier allows 10 million reads a month [V] |

### M8 — V2: Greater Brisbane and the last walk (L)
**Scope:**
- Zone grows to Greater Brisbane: tiles, more landmarks, more terrain.
- **Moved from M6:** landmark levels of detail and loading within 2 km / unloading beyond 4 km (§5.2), which only matter once the zone is large.
- A separate data repository is reconsidered here, if large files such as PMTiles make deploys from this repository awkward.
- Last walk: A* in the browser over a pedestrian graph built offline from OpenStreetMap footpaths, from the alighting stop to a chosen place, drawn as a route line with distance and walking time. No turn-by-turn voice.
- Building heights from LiDAR point clouds (ground removed, highest building points per footprint) to replace default heights.
- Optional: rewrite the position estimator in C++ compiled to WebAssembly, measured against the TypeScript version. A learning goal for the owner, kept only if it is faster.
- An evaluation of expanding to all of South East Queensland.

| Risk | Mitigation |
| --- | --- |
| Pedestrian graph for Greater Brisbane too large for a phone | Build one graph per area and load only the graph around the alighting stop |
| LiDAR processing too heavy for GitHub Actions | Run it on the laptop twice a year; publish only the result |
| Walking directions looked at while walking go against BrisPulse's safety aim | Show the whole route before walking; no live turn prompts |

## 7. Licences and attribution
| Source | Licence | Where credited |
| --- | --- | --- |
| TransLink GTFS and GTFS-Realtime | CC BY 4.0 (wording awaiting TransLink's reply, see the roadmap) | About page and map corner |
| OpenStreetMap data | ODbL: credit "© OpenStreetMap contributors". Tiles we derive from it in V1 are a produced work; the derived database itself would be shared under ODbL if published | Map corner |
| OpenFreeMap (MVP tiles) | Free, commercial use allowed; no automated bulk fetching (§5.2). Attribution "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", added automatically by MapLibre [V: openfreemap.org, 2026-11-29] | Map corner |
| Queensland LiDAR (V1) | CC BY 4.0 for the captures used [A: per tile] | About page |
| Brisbane City Council data (V1) | CC BY 4.0 | About page |
| Landmark models | Made for this project: the owner's own work, except Story Bridge (made by Claude with a Blender script) | Repository licence |

## 8. Decisions on the former open questions (2026-11-29)
No questions remain open. The owner decided:
1. **"Near me" downloads every stop in South East Queensland (M7).** 12,863 boardable stops (13,133 rows minus 270 parent stations) as ID, name and coordinates take 812 kB, or **217 kB gzipped** [V: 2026-11-28 schedule], small enough to cache once, and it keeps the location on the phone.
2. **Destination alerts work only in the foreground.** Background alerts would need Web Push from a server that stays awake, which the free plan does not allow (§4.6). The app tells the rider so when a destination is set.
3. **No gamification in M6-M8.** The three differentiating features (§1.5) carry the demo; gamification can be reconsidered after M8.
4. **The test ride that decides M6 is a downstream CityCat ride**; buses join the done criteria in M7 (decided with the M6 revision).
5. **The data pipeline and the GitHub Pages output stay in this repository** for M6, to be reconsidered in M8 if large files arrive (decided with the M6 revision).
