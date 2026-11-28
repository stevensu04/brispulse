# BrisPulse — Ride Mode: System Architecture & Product Design Plan

**Status:** Proposed, for owner and developer evaluation (2026-11-29). Nothing in this document is built yet.
**Milestones covered:** M6 (MVP), M7 (V1), M8 (V2). Progress is recorded in the [Implementation Roadmap](BRISPULSE-IMPLEMENTATION-ROADMAP.md), not here.
**Builds on:** [Architecture](BRISPULSE-ARCHITECTURE.md) (especially §19, live-only deployment), [Data source research](BRISPULSE-DATA-SOURCE-RESEARCH.md).

Labels, as in the other BrisPulse documents: **[V]** verified by measurement or by reading the source; **[A]** assumption still to be checked; **[P]** proposal that needs owner approval.

## Owner decisions this plan follows (2026-11-29)

| Topic | Decision |
| --- | --- |
| Where it lives | Inside BrisPulse, as a new "Ride" view, not a separate app |
| First experience | (a) Passenger ride-along first, then (d) remote viewing, then (b) walking. **No driving navigation** |
| Platform | Installable web app (PWA) with partial offline use; no App Store. Test devices: iPhone 13 Pro and iPhone 18 Pro |
| Stack | TypeScript web: the existing React + MapLibre app, with three.js for 3D models. Unity/C# and Google Photorealistic 3D Tiles are out |
| Camera | Third-person, following the vehicle |
| Visual style | Low-poly / white-box city, hand-modelled landmarks |
| Budget | At most US$3-5 a month, preferably US$0. No always-on paid server. Any paid storage must have usage alerts |
| Data age | Data older than three years is acceptable; map data refreshed every six months |
| Area | Start with CBD + South Bank + Kangaroo Point, expand to Greater Brisbane, maybe all of TransLink's South East Queensland network later |
| Brisbane character | Day/night synced to Brisbane time; decorative weather only; trees at their real positions; CityCat ferries moving on the river from live positions |
| No signal (tunnels) | The vehicle keeps moving on an estimated position |
| Licences | OpenStreetMap's ODbL accepted |
| Purpose | A portfolio piece: practical first, with at least one feature existing apps do not have |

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
1. Opens BrisPulse from the home screen and taps **Ride**.
2. **Finds the ride** in one of three ways:
   - **Near me:** the phone's location is read once. Nearby stops are found **on the device**, from a stop list it has downloaded, so the location never leaves the phone. The rider picks a stop and then an arriving trip.
   - **By route:** types a route number such as "199" and picks the trip by direction and the next vehicle.
   - **Watch live:** picks any running vehicle from the existing map (this is the remote-viewer entry).
3. **Optionally sets the destination stop** from the trip's remaining stops.
4. **Ride view:**
   - a 3D third-person camera follows the vehicle;
   - the overlay shows the next stop, stops remaining, arrival time at the destination with a confidence range, and the data state (Live / Estimated / Stale).
5. **Window-side guide:** when a landmark comes into view, a card says which side it is on (for example "Story Bridge, on your left") with one line about it.
6. **Approaching the destination:** "2 stops to go", then "Your stop is next". These alerts are shown in the app and, if the rider allowed it, played as a sound. They work only while the app is open (see §4.6).
7. **Arrival:** a short summary (scheduled time against actual time), then back to the map. In V2, the last walk starts from here.

### 1.4 Core loops
- **Ride loop (every 10-15 s):** fetch the trip's live state → correct the position estimate → update the stops remaining, the arrival time and the data state → raise an alert if a threshold was crossed.
- **Frame loop (every frame, at the target frame rate):** read the estimated position for "now" → move the camera rig → update the vehicle model, sun and landmarks → draw.
- **Remote-viewer loop:** browse the live map → follow a vehicle → switch to another vehicle or to the next ferry on the river.

### 1.5 Features no existing app offers
These are the creative part the owner asked for. Each depends only on data BrisPulse already reads.
1. **Window-side landmark guide.** It works out which side of the vehicle a landmark is on, from the direction of travel along the route shape and the bearing to the landmark. It is useful to tourists and works with no extra data source.
2. **Ghost vehicle.** A translucent second vehicle shows where the service *would* be if it were on time. The gap between the two shows the delay at a glance. It is computed from the predicted delay at the next stop, so it does not need `stop_times.txt` (§4.4).
3. **Honest certainty.** Each arrival time carries a range, and the vehicle is drawn differently when its position is estimated rather than reported. This follows the BrisPulse rule never to present stale data as live.

### 1.6 Success measures [P]
| Measure | Target |
| --- | --- |
| Time from tapping Ride to following a vehicle (warm service) | ≤ 15 s, including finding the trip |
| Position error, estimate against the next reported position (replayed feed data) | median ≤ 40 m, 90th percentile ≤ 120 m |
| Arrival time error at the destination stop, 5 minutes before arrival | median ≤ 60 s |
| Frame rate on the iPhone 13 Pro during a 30-minute ride | ≥ 30 fps sustained (§5) |
| Mobile data used in a 30-minute ride (after the first visit) | ≤ 10 MB |

The position and arrival-time targets are first guesses. Phase 0 measures what the feeds allow and may change them.

## 2. Tech stack and rationale

| Layer | Choice | Why | Rejected, and why |
| --- | --- | --- | --- |
| App shell | Existing React 19 + TypeScript + Vite app [V], made installable as a PWA (web app manifest and a service worker built with Workbox) | No rewrite. The owner wants a TypeScript web stack | Native or Unity: App Store cost and install friction; Unity web builds are memory-heavy on iOS Safari (community reports put an empty build near 200 MB) |
| Map | Existing MapLibre GL JS 6.18 [V], buildings drawn as `fill-extrusion` from vector tiles | Already in the app, free, open source, supports 3D extrusions, terrain and custom WebGL layers | Mapbox GL: paid beyond a free tier, and a licence change from MapLibre |
| 3D models | three.js, drawn inside the MapLibre scene through a custom layer | Full control of models, lights and instancing. MapLibre documents this pattern | deck.gl: a second renderer with its own camera to keep in sync. CesiumJS: a full globe engine and large download, not needed for one city [A] |
| Model format | glTF 2.0 (`.glb`) compressed with gltfpack (meshopt geometry compression, quantised positions) | Standard web 3D format; small files; fast decoding | FBX/OBJ: not web-native. Draco: larger decoder [A] |
| Sun position | Computed on the device from Brisbane time and the sun-position formulas (a small library such as SunCalc, or about 60 lines of code) | No network needed. Brisbane has no daylight saving [V: feed timezone is `Australia/Brisbane`] | A weather or sun API: unnecessary, adds a dependency |
| Routing engine | **None in the MVP.** Ride mode follows the vehicle's own route shape, so there is nothing to route. V2's last walk uses A* in the browser over a pedestrian graph built offline from OpenStreetMap footpaths | Keeps the US$0 budget and the no-server rule | OSRM, Valhalla, GraphHopper: each needs an always-on server with gigabytes of memory for a region [A], which breaks the budget |
| Backend | Existing FastAPI service, live-only (no database), on Render's free plan: 0.1 CPU, 512 MB memory [V]; uses about 110 MiB [V] | Already deployed and monitored. Gets two new endpoints (§4.5) | A second service: more to run for no gain |
| Server data | Unchanged: no database. The schedule stays in memory | Architecture §19 | — |
| Static data hosting | **GitHub Pages** for the route-shape pack, the stop pack, landmark models and their manifest. Free for a public repository, no card needed. V1 vector tiles: GitHub Pages if they fit its limits, otherwise Cloudflare R2 with usage alerts | No card, no bill, serves files over a CDN | R2 in the MVP: the MVP's files are a few megabytes, so it is not needed yet. Render static files: every data refresh would need a redeploy |
| Pipeline | GitHub Actions (free for public repositories), Python (the project's existing language), osmium, Planetiler or tippecanoe (vector tiles), GDAL (terrain), gltfpack. Blender for landmarks, by hand | Runs without a server; the results are versioned files | A cloud build server: costs money |
| Device storage | Cache API through the service worker; IndexedDB for small state (the last trip and settings) | Standard and available in Safari | localStorage: too small and synchronous |
| Tests | Existing Vitest, pytest and Playwright. New: estimator tests that replay recorded feed data | One position-estimation module carries most of the risk, so it gets most of the testing | — |

## 3. 3D data and asset pipeline

### 3.1 Sources

| Data | Source and licence | Coordinate system | Changes how often | Used for |
| --- | --- | --- | --- | --- |
| Route shapes, stops, trips | TransLink GTFS static zip, CC BY 4.0 | WGS84 | Republished about every two weeks (zips dated 2026-11-13 and 2026-11-28 [V]; two data points only) | Vehicle path, stop positions |
| Live vehicles and predictions | TransLink GTFS-Realtime (already collected by the backend) | WGS84 | Every 10-20 s [V] | Position, predicted arrivals |
| Buildings, roads, water, trees | OpenStreetMap, ODbL. MVP: through OpenFreeMap's hosted tiles (already used). V1: our own build | WGS84 | Every 6 months (owner decision) | Low-poly city |
| Terrain (V1) | Queensland LiDAR 1 m DEM through ELVIS. Free if more than 3 years old, mostly CC BY [V: ELVIS and Queensland pages] | GDA2020 / MGA zone 56 (EPSG:7856), or GDA94 / MGA zone 56 (EPSG:28356) for older captures [A: read from each tile's metadata] | Once | Kangaroo Point cliffs, river banks |
| Street and park trees (V1) | Candidates: Brisbane City Council "Protected Vegetation — Council Vegetation", CC BY 4.0 (whether it holds individual tree points is not verified [A]); otherwise OpenStreetMap trees: 703 tree points in the MVP zone [V] | WGS84 or MGA56 | Every 6 months | Trees at real positions |
| Landmarks | Modelled by the owner in Blender from public reference photos (owner's own work) | Local metres, anchored in WGS84 | When a landmark changes | Story Bridge, Wheel of Brisbane, The Star Brisbane and others |

**Measured in the MVP zone** (latitude −27.4870 to −27.4580, longitude 153.0130 to 153.0420; about 3.2 km north-south by 2.9 km east-west) [V, OpenStreetMap through Overpass, 2026-11-29]:
- 4,916 building outlines and 346 building parts.
- In a smaller box over the CBD and South Bank, only 11 % of 1,351 buildings carry a `height` tag and 46 % a `building:levels` tag. **About half the buildings will be drawn at a default height** until V1 fills heights from another source (§3.4).

### 3.2 Pipeline overview

```text
  ACQUIRE                     PROCESS                          VALIDATE              PUBLISH (GitHub Pages)
  ───────                     ───────                          ────────              ──────────────────────
  TransLink GTFS zip ──auto──▶ shapes → encoded polylines ────▶ counts, sizes ──────▶ /data/gtfs/<feed-version>/shapes.json
     (checked every 6 h)       stops → compact stop list                              /data/gtfs/<feed-version>/stops.json
                                                                                       /data/gtfs/current.json  (pointer)
  OpenStreetMap extract ─manual▶ clip to zone (osmium) ──────▶ tile count, size ────▶ /data/tiles/<yyyy-mm>/brisbane.pmtiles   (V1)
     (every 6 months)          vector tiles (Planetiler/tippecanoe)
                               drop landmark footprints, keep heights
  ELVIS LiDAR DEM ──────manual▶ reproject to web mercator (GDAL) ▶ elevation spot checks ▶ /data/terrain/<yyyy-mm>/terrain.pmtiles (V1)
     (once)                    encode as Terrarium RGB tiles
  Blender (owner) ──────manual▶ export .glb → gltfpack ──────────▶ triangle and size ───▶ /data/landmarks/<name>-<hash>.glb
                               write anchor into manifest         budgets, anchor in zone /data/landmarks/manifest.json
```

"auto" runs in GitHub Actions on a schedule; "manual" is started by hand from the same workflow file. Every published path contains a version or a content hash, so files never change after publication and can be cached for a year.

### 3.3 Route shapes and stops (automated)
Measured on the 2026-11-28 schedule [V]:
- `shapes.txt` holds **1,541,788 points in 2,906 shapes**: 1,342 bus, 1,488 rail, 65 ferry, 11 tram. Every shape is used by at least one trip.
- 2,021 shapes touch the MVP zone.
- Neither `shapes.txt` nor `stop_times.txt` has `shape_dist_traveled`, so distances along a shape must be computed.

**Encoded as polylines, all 2,906 shapes take 5.1 MB, or 0.6 MB gzipped; a typical shape is 1.5 kB.**

**Why a prebuilt file and not the backend:** parsing `shapes.txt` took 5.2 s on a development laptop, using 13 MB of memory at peak. Render's free plan has 0.1 CPU, so the same parse could add tens of seconds to every cold start [A: Phase 0 measures it]. A cold start already takes about 35 s to live data [V]. So a GitHub Actions job builds the pack instead:
1. Every 6 hours it checks the zip's `Last-Modified` header.
2. When the header changes, it writes `shapes.json` and `stops.json` under a folder named after the same version key the backend reports as `static_version`.
3. It updates `current.json` to point at the new folder.

The backend gains one small change: it keeps each trip's `shape_id`, which live-only mode currently drops [V: not in the reference built at start-up]. There are only 2,906 distinct IDs, so they can be stored once and referenced.

**Version mismatch:** after TransLink republishes, the backend may load the new schedule before the pack exists, a gap of up to 6 hours. The client then uses the newest pack that contains the trip's `shape_id`. If none has it, the vehicle is shown at its reported positions without snapping to the route, and the overlay says so.

### 3.4 Buildings and basemap
- **MVP:** keep OpenFreeMap's tiles. Add a `fill-extrusion` layer that reads `render_height` and `render_min_height` from the `building` layer. Use one light-grey colour with brightness by height, so the city reads as a white-box model.
  - Landmark models sit on top of OpenStreetMap footprints. If a footprint shows through a model, raise or hide it with a filter on the feature where the tiles allow it [A: OpenFreeMap tiles may not carry OSM IDs; checked in Phase 0].
- **V1:** build our own tiles for the zone, so that:
  - landmark footprints can be removed;
  - trees can be included;
  - missing heights can be filled (first from `building:levels` × 3.2 m, later from LiDAR heights in V2);
  - the tiles can be cached for offline use.
  The output is one PMTiles file read directly by MapLibre through HTTP range requests. If it fits GitHub Pages' limits it goes there; otherwise it goes to Cloudflare R2 (free tier 10 GB storage, 10 million reads a month, no egress fees [V: R2 pricing page]) with usage alerts set before the first upload.

### 3.5 Landmarks (manual, Blender)
**Modelling rules** [P], written so they can double as a Blender learning checklist:
- **Units and placement:** metres, with the origin at the landmark's ground anchor point and +Z up in Blender (the glTF exporter converts this to +Y up).
- **Detail:** low-poly, flat shading, one material using a 256 × 256 palette texture or vertex colours, so each model is one draw call.
- **Triangle budgets:** hero landmarks (Story Bridge) ≤ 30,000 triangles; other landmarks ≤ 15,000; vehicles ≤ 2,000.
- **Export:** `.glb`, then gltfpack. File budget after compression: ≤ 300 kB per landmark.

**The manifest entry for each landmark holds:** name, file, anchor longitude/latitude, ground elevation, rotation (degrees from north), scale, the OpenStreetMap footprints to hide, and a one-line description for the window-side guide.

**Landmark order** [P]:
- MVP: Story Bridge, Wheel of Brisbane, The Star Brisbane (Queen's Wharf).
- V1: Victoria Bridge, Brisbane City Hall, South Bank Parklands features, Kangaroo Point cliffs (from terrain plus a model), Queen Street Mall entrance.

### 3.6 Terrain (V1)
1. Download the 1 m DEM tiles that cover the zone from ELVIS, choosing captures more than three years old.
2. Read each tile's coordinate system from its metadata.
3. Reproject to web mercator with GDAL.
4. Encode as Terrarium RGB tiles up to zoom 16, and package them as PMTiles.

The size is unknown until it is built. The budget is ≤ 200 MB for the zone [P].

**Risk:** buildings drawn as extrusions on top of terrain may float or sink on slopes. Phase 0 tests one block of Kangaroo Point; if it fails, terrain is drawn only away from buildings (cliffs and river banks).

### 3.7 Coordinate reference rules
- **Everything at runtime is WGS84 longitude/latitude.** GTFS, OpenStreetMap and device GPS are already WGS84.
- **Queensland and Council inputs are reprojected in the pipeline**, never in the browser:
  - GDA2020 (EPSG:7856 or EPSG:7844) is treated as equal to WGS84. In 2026 the two differ by about 0.4 m [A: about 7 cm a year of plate motion since 2020], which does not show in a low-poly city.
  - **GDA94 inputs** (EPSG:28356 or EPSG:4283) are about 2 m off and **must be transformed with the published GDA94→GDA2020 grid**. The pipeline refuses a GDA94 input unless it has been transformed.
- **three.js works in local metres around one origin**: (153.0275, −27.4725), the centre of the MVP zone. Large coordinates in 32-bit floats make models shake, so each model's matrix is built relative to that origin.
- Web mercator stretches distances by about 1.13 at Brisbane's latitude. MapLibre's conversion from metres to mercator units handles this; models must never be scaled by hand.

### 3.8 Refresh cadence
| What | When | How |
| --- | --- | --- |
| Shapes and stops | Every TransLink republish | Automatic, checked every 6 h |
| OpenStreetMap tiles (V1) | January and July | Workflow started by hand; the diff is reviewed before publishing |
| Terrain | Once; again only if a better free capture appears | By hand |
| Landmarks | When the real landmark changes | Owner, in Blender |

## 4. Core system architecture

### 4.1 Components

```mermaid
flowchart LR
  subgraph Device["Phone browser (PWA)"]
    UI["UI overlay (React)<br/>next stop · ETA range · data state · alerts"]
    TP["Trip progress<br/>stops remaining · destination alert"]
    POS["Positioning<br/>along-track estimator · dead reckoning<br/>(device GPS: V1, optional)"]
    CAM["Camera rig<br/>third-person follow · smoothing"]
    SCN["Scene<br/>MapLibre extrusions + three.js layer<br/>landmarks · vehicles · ghost · sun"]
    DC["Data client<br/>polling · retry · last snapshot"]
    SW["Service worker<br/>Cache API: shell, packs, models, tiles"]
  end
  subgraph Render["Render free plan"]
    API["FastAPI live-only<br/>/trips/{id}/live · /stops/{id}/arrivals"]
    COL["Collector<br/>GTFS-RT every 30-120 s + schedule in memory"]
  end
  subgraph Pages["GitHub Pages (static)"]
    PACK["shapes.json · stops.json<br/>landmarks manifest + .glb<br/>(V1: brisbane.pmtiles, terrain)"]
  end
  TL["TransLink feeds"] --> COL --> API
  DC <-->|"every 10-15 s"| API
  SW <--> PACK
  DC --> POS
  SW --> POS
  POS --> TP --> UI
  POS --> CAM --> SCN
  POS --> SCN
  UI -->|"rider choices"| TP
  OFM["OpenFreeMap tiles (MVP)"] --> SCN
```

### 4.2 Module responsibilities
| Module | Input | Output | Notes |
| --- | --- | --- | --- |
| Data client | Trip ID | The trip's live state every 10-15 s; keeps the last good snapshot | Never shows a stored snapshot as live. Backs off when the service is waking up (existing "waking up" state) |
| Positioning | Shape polyline, the trip's live state, clock | Position along the route in metres, speed, data state, confidence | Pure TypeScript with no rendering, so it can be tested by replaying recorded data |
| Trip progress | Position, upcoming stops with predictions, destination | Stops remaining, arrival time and range, alert events | Alerts fire once per threshold |
| Camera rig | Position and direction of travel | Camera centre, bearing, pitch, zoom for each frame | Critically damped spring, so there is no snapping |
| Scene | Camera, position, sun, manifest | Pixels | Owns the three.js layer, model loading and unloading, quality tier |
| UI overlay | Trip progress, data state | React components | Uses the existing five states: loading, empty, stale, unavailable, error |
| Service worker | Requests | Cached responses | §5.3 |

### 4.3 Loops in sequence

```text
every 10-15 s (data loop)                      every frame (render loop)
─────────────────────────                      ─────────────────────────
DataClient ── GET /trips/{id}/live ──▶ API     t = now
   │ vehicle position + time, predictions      s, v, state = Positioning.at(t)
   ▼                                           CameraRig.follow(point(s), tangent(s+40 m))
Positioning.correct(observation)               Scene: move vehicle to s, ghost to s_ghost(t)
   │ project position onto the shape           Scene: sun from Brisbane time (every 60 s)
   │ blend the correction over 2 s             Scene: draw MapLibre + three.js layer
   ▼
TripProgress.update() ──▶ UI (next stop, ETA range, Live/Estimated/Stale, alerts)
```

### 4.4 Position estimator
**State:** distance along the shape `s` (metres), speed `v` (m/s), time of the last observation, data state.

**On each reported position:**
1. Project the position onto the shape and take the nearest point at or ahead of the current `s`. This rejects jumps backwards caused by GPS noise. A jump of more than 300 m backwards resets the state instead.
2. Blend the displayed position to the new value over 2 s rather than jumping.

**Between reports (dead reckoning):**
- `s` advances at a speed chosen so the vehicle reaches the next stop at its **predicted** arrival time. Each stop's position on the shape comes from projecting its coordinates onto the shape once per trip.
- While a stop's predicted dwell time has not passed, `s` is held at that stop.
- `s` never passes the next stop before its predicted arrival time.

TransLink's vehicle positions carry no speed or bearing [V], which is why the speed comes from predictions.

**Data states** (thresholds reuse the 90-second "live" limit already in BrisPulse [V]):
| State | Condition | How it is shown |
| --- | --- | --- |
| Live | Last vehicle report ≤ 90 s old | Solid vehicle |
| Estimated | Report older than 90 s, or the network is down (tunnels), and predictions are less than 10 minutes old | Vehicle with a dashed outline; ETA range widened by 30 s for each minute since the last report |
| Stale | No report or prediction in the last 10 minutes | Vehicle stops at its last estimated position; message asks the rider to check outside |

**Ghost vehicle:** the same estimator run with every predicted time shifted back by the trip's current delay at the next stop. It shows the on-time position without needing `stop_times.txt`.

### 4.5 Backend changes
1. **Keep `shape_id` for each trip** in the live-only reference. Phase 0 measures the memory cost.
2. **`GET /api/v1/trips/{trip_id}/live`** returns, in the existing envelope:
   - the vehicle's latest position and its age;
   - the upcoming stops with coordinates, predicted times and delays;
   - the `shape_id`, route, mode and headsign;
   - the `static_version`.
   Target size: ≤ 5 kB. **This replaces polling the full vehicle list** (695 kB raw, 98 kB gzipped [V]), which over a 30-minute ride at 15 s would cost about 12 MB.
3. **`GET /api/v1/stops/{stop_id}/arrivals`** returns the trips predicted to call at a stop in the next 60 minutes, from the trip updates already in memory.

Both endpoints follow the existing rules: `null` never `0`, freshness in `meta`, `Cache-Control: max-age=10`, and TypeScript types generated from OpenAPI.

### 4.6 Privacy and device behaviour
- **Location stays on the device.** "Near me" reads the position once, finds stops in the downloaded stop list, and sends only the chosen stop ID.
- **Screen stays on** during a ride through the Screen Wake Lock API, available in Safari since 16.4 [A: confirm in home-screen mode on both iPhones in Phase 0].
- **Alerts work only while the app is in the foreground.** iOS suspends a web page when the screen locks, and Safari has no vibration API [A]. Web Push could wake the phone, but it would need the server awake and sending, which conflicts with the free plan. So background alerts are **not promised in the MVP**, and the app says so when the rider sets a destination.

## 5. Performance budget and optimisation

### 5.1 Budgets [P]
| Item | iPhone 18 Pro | iPhone 13 Pro | Notes |
| --- | --- | --- | --- |
| Frame rate during a ride | 60 fps | ≥ 30 fps sustained over 30 min | Measured after 10 min, when the phone is warm |
| Draw calls added by three.js | ≤ 40 | ≤ 40 | One per landmark, one per vehicle type (instanced), one per tree species (instanced) |
| Triangles drawn by three.js | ≤ 300,000 | ≤ 150,000 | Landmarks plus vehicles plus trees near the camera |
| Tab memory (Safari Web Inspector) | ≤ 300 MB | ≤ 250 MB | iOS can close a tab at around 500 MB [A: community reports] |
| JavaScript, gzipped | ≤ 600 kB in total | same | Today: 91 kB app + 292 kB map [V]. three.js adds roughly 150 kB [A], loaded only by Ride |
| First Ride visit, data | ≤ 3 MB | same | Shapes pack 0.6 MB [V] + stop pack + MVP landmarks ≤ 1 MB |
| 30-minute ride, data (later visits) | ≤ 10 MB | same | Mostly map tiles; the trip's live state is ≤ 5 kB per 15 s |
| Battery, 30-minute ride, screen on | ≤ 10 % | ≤ 12 % | Measured with Low Power Mode off |

### 5.2 Level of detail and streaming
- **Buildings:** MapLibre's vector tiles already reduce detail by zoom. Extrusions are drawn only from zoom 14. The follow camera stays between zoom 15.5 and 17.5.
- **Landmarks:** loaded when within 2 km of the camera and unloaded beyond 4 km (the gap prevents loading and unloading repeatedly at the boundary). Each has two levels of detail: full detail within 800 m, and a version with about a quarter of the triangles beyond that.
- **Trees:** one low-poly mesh per species (≤ 150 triangles), drawn as instances, only within 600 m of the camera, at most 2,000 at once.
- **Vehicles:** only the followed vehicle and its ghost are 3D models. Other vehicles stay as the existing 2D circles.
- **Corridor prefetch:** when a trip is chosen, the service worker downloads the tiles covering a 300 m band along the remaining route at the follow zoom levels. They are then available in tunnels. Prefetching from OpenFreeMap must respect its usage terms [A]; the V1 self-built tiles remove that question.

### 5.3 Caching
| What | Strategy | Invalidated by |
| --- | --- | --- |
| App shell (HTML, JS, CSS) | Precached at install | New build hash |
| `shapes.json`, `stops.json` | Cache first | New `static_version` folder |
| Landmark `.glb` files and manifest | Cache first, immutable | Content hash in the file name |
| Map tiles | Stale while revalidate; corridor prefetch during a ride | Tile version in the URL (V1) |
| Trip live state | Network first, 4 s timeout, then the last snapshot **marked Stale** | Every request |

**Storage budget:** ≤ 200 MB for the site. Safari removes stored data of sites not used for 7 days unless they run as home-screen apps, where the count follows actual use of the app [V: WebKit storage policy]. So the app asks riders to add it to the home screen.

### 5.4 Quality tiers
The app measures the average frame time over 5 seconds and drops one tier when it is over budget. It never raises the tier during a ride, to avoid flicker.

| Tier | What changes |
| --- | --- |
| High | Everything on, frame rate uncapped |
| Medium | Trees off; landmarks use the reduced model at every distance |
| Low | Frame rate capped at 30 fps; buildings flat-shaded with no extrusion lighting |
| 2D | No three.js. The existing 2D map with the vehicle followed |

### 5.5 How it is measured
- Safari Web Inspector timelines on both iPhones.
- A development-only on-screen readout of frame time, draw calls, triangles and memory.
- A 30-minute replayed ride, so that every run of the test is the same. Results go into the roadmap like the earlier M2-M5 measurements.

## 6. Phased roadmap

No calendar dates: the owner builds at his own pace. Sizes are relative (S, M, L).

### Phase 0 — Spikes (S each). Go/no-go before M6
| Spike | Question | Go if |
| --- | --- | --- |
| S1 Shapes on the server | What does keeping `shape_id` per trip cost on Render (memory and wake time)? | ≤ 30 MB extra and ≤ 3 s extra wake time |
| S2 Estimator replay | Record 60 minutes of vehicle positions and predictions for 10 trips (bus and ferry), then replay them | Meets the §1.6 position targets, or the targets are reset with the owner |
| S3 3D layer on the phones | One test landmark (20,000 triangles) and 4,916 extrusions in the MVP zone, measured on both iPhones | iPhone 13 Pro holds ≥ 30 fps for 10 minutes |
| S4 PWA behaviour | Home-screen install, Wake Lock, behaviour when the screen locks and unlocks, storage after 7 days | Wake Lock holds for a 30-minute ride |
| S5 Footprints under landmarks | Can the OpenStreetMap footprint under a landmark be hidden in OpenFreeMap's tiles? | Yes; otherwise V1's own tiles move earlier |
| S6 Blender first model | The owner models the Wheel of Brisbane following §3.5 (the tutoring starts here) | Under budget, and placed correctly on the map |

### M6 — MVP: ride along in the CBD, South Bank and Kangaroo Point (L)
**Scope:**
- Ride view for buses and CityCat ferries, starting from route search or "watch live". "Near me" with the on-device stop list.
- Position estimator with dead reckoning and the three data states.
- Trip progress, destination stop, alerts in the foreground.
- Low-poly OpenFreeMap extrusions in the zone, plus three landmarks: Story Bridge, Wheel of Brisbane, The Star Brisbane.
- Sun and lighting synced to Brisbane time.
- The shapes and stops pipeline, and the two new endpoints.
- Installable PWA with the app shell and packs available offline.

**Done when:**
- The §1.6 targets are met on replayed data.
- Both iPhones meet §5.1 on a real 30-minute ride on route 199 or a CityCat, measured and written in the roadmap.
- The vehicle keeps moving through a network loss of at least 2 minutes and shows "Estimated".
- Tests cover the estimator, the endpoints and the alert thresholds.

| Risk | Mitigation |
| --- | --- |
| Vehicle reports lag 6-36 s and some are hours old [V] | Estimator treats reports older than 90 s as not live; data states shown to the rider |
| Trips without a live vehicle (about one in ten in the M2.5 measurement [V]) | Follow on predictions alone in the Estimated state, and say so |
| Cold start of the free host (23 s to first answer, 35 s to live data [V]) | Show the existing waking-up state; the packs and landmarks load from GitHub Pages meanwhile |
| Ferries and buses share one estimator, but ferries stop for longer at terminals | Hold rule at stops uses the predicted departure time, not a fixed dwell |
| Safari suspends the page when the screen locks | Wake Lock, plus re-synchronise the estimator from the newest data the moment the page is visible again |

### M7 — V1: Brisbane character and offline (L)
**Scope:**
- Own vector tiles for the zone: landmark footprints removed, trees, heights filled from levels.
- Terrain from the LiDAR DEM (Kangaroo Point cliffs, river banks).
- Window-side landmark guide and ghost vehicle.
- Corridor prefetch for tunnels.
- Five more landmarks.
- Decorative weather (rain on the overlay, cloudier sky), with no weather data source.
- Trains added.
- Optional on-device GPS check that the rider is really on the followed vehicle.

**Done when:** a 30-minute ride through an underground section uses no network for map data; the guide names landmarks on the correct side in a replayed ride along the river; the §5 budgets still hold with trees and terrain on.

| Risk | Mitigation |
| --- | --- |
| Tiles too big for GitHub Pages | Cloudflare R2 with usage alerts set first; or tighten the zone and maximum zoom |
| Extrusions float or sink on terrain | Terrain only where there are no buildings, as tested in Phase 0 |
| Council tree data has no individual points | Use OpenStreetMap trees, and add missing trees by hand in a small GeoJSON file |
| No cost cap on R2 | Usage alerts plus a monthly check in the roadmap; files are small, and the free tier allows 10 million reads a month [V] |

### M8 — V2: Greater Brisbane and the last walk (L)
**Scope:**
- Zone grows to Greater Brisbane: tiles, more landmarks, more terrain.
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
| OpenFreeMap | Its own terms [A: re-read before corridor prefetch] | Map corner |
| Queensland LiDAR (V1) | CC BY 4.0 for the captures used [A: per tile] | About page |
| Brisbane City Council data (V1) | CC BY 4.0 | About page |
| Landmark models | Owner's own work | Repository licence |

## 8. Open questions for the owner
1. **The "near me" stop list** sends nothing to the server, but it means downloading every stop in South East Queensland (13,125 stops; estimated at a few hundred kilobytes gzipped [A]). Is that acceptable, or should "near me" be limited to the MVP zone at first?
2. **Destination alerts only in the foreground** (§4.6). Acceptable for the MVP?
3. **Which test ride** defines "done" for M6: route 199 through the CBD, a CityCat between South Bank and the CBD, or both?
4. **Repository:** should the data pipeline and the GitHub Pages output live in this repository, or in a separate public `brispulse-data` repository so that data commits do not mix with code history? This plan assumes a separate repository [P].
5. **Gamification** (asked earlier, not answered): leave it out of M6-M8?
