# BrisPulse — Changelog

Notable project changes, newest first. Planning and research entries are included until application code exists.

## 2026-12-22

### Ride view: a bus that looks like a bus
- The bus now has windows, wheels, a rear window with tail lights, and an air conditioner on the roof. Dark glass at the front of the roof shows which way it is going. Before, it was a plain block with two equal ends.
- While a position is ESTIMATED or STALE, the see-through vehicle shows only its outside, not every part inside it.

### Ride view: shorter stop names
- Stop names fit on a phone: "ferry terminal" is left out, and a platform or stop number moves to the line above the name ("Next stop · 200 m · platform 1"). The list for choosing your stop keeps the full names.

### Ride view: larger vehicles
- The bus and the CityCat are drawn larger than life, so they are easy to find on a phone: about 3.8 times for a moving bus and 1.6 times for a CityCat, and less when the camera is closer.

### Ride view: the map credits are no longer covered
- The card at the bottom now sits above the map credits. Before, on a phone, it hid the whole line with TransLink's licence credit.

### Ride view: stops on the map, warmer buildings and a dark theme
- Every stop of the trip is a dot on the route. The next one is larger and has its name above it, and the card at the bottom says how far it is ("Next stop · 450 m").
- Buildings are a warm off-white near the colour of the ground, with softer shading, instead of grey. The route line is solid and thicker.
- The Ride view now follows the app's light or dark theme, and changes during a ride without losing the vehicle: map, buildings, route, landmarks and cards. The Replay page stays light.

### Ride view: the route is drawn when the map is unavailable
- When OpenFreeMap cannot be reached, the Ride view now shows the route line and the vehicle marker on a plain background, as its note says. Before, the line was missing.
- It also changes to this 2D view when only OpenFreeMap's tile index fails. Before, it could stay in 3D with no map under the vehicle.

### Map colours in the style of Apple Maps
- The live map and the Ride view now have blue water, green parks and woods, cream land and grey roads instead of all greys. The colours follow Apple Maps, but paler, so the early and late dots stand out more than before.
- The dark map has the same colours in dark versions. Its parks and woods were never drawn before; now they are.
- Buildings, vehicles, the route line and the early / late colours are unchanged.

### New logo and navigation
- The logo is now the owner's dolphin, in the header of the main app and the Replay page, on the browser tab and on a phone's home screen. On dark surfaces its body is filled with white. The artwork is `brand/dolphin.webp`; `brand/make_icons.py` makes the sizes the pages use.
- The navigation is text only. The current page is a filled block: navy in the light theme, off-white in the dark one.
- The mode, route and alert filters use the same filled block in one joined row, without icons, instead of separate pills. On a phone the mode filter now fits on one line.
- Buttons, links and focus rings are navy or off-white instead of teal. Blue stays out of the controls because on the map it means early. The Ride view's teal route line and the LIVE / ESTIMATED / STALE colours are unchanged.

### Ride mode: Story Bridge modelled in Blender
- The bridge in the Ride view now has the real bridge's shape: peaks over the two main piers, a sagging curve to a shallow middle, ends that run down to the deck, K-shaped bracing, arched concrete piers and the start of the southern approach. 4,320 triangles, 277 KB, still one draw call.
- Claude modelled it with a Blender script (`landmarks/tools/story_bridge.py`) at the owner's request. The owner modelled the Wheel of Brisbane and its pavilion by hand.
- Fixed: the bridge stood 3.5° askew. It now lies along the Bradfield Highway. Its position over the river was checked against OpenStreetMap and was right.
- The stand-in and its Node script are gone.

## 2026-12-21

### iPhone 13 Pro: the new Ride behaviour checked on the phone
- On the owner's iPhone 13 Pro the Wheel card now comes up as a heads-up and goes once the Wheel is in view, the Story Bridge cards say ahead then overhead, and the screen stays on after one tap with Auto-Lock at 1 minute. 59-60 fps throughout; at most 3 draw calls for the 3D layer.

### Ride mode: the landmark card is a heads-up (merged, PR #21)
- The "Wheel of Brisbane · on your right" card now works like a guide's announcement: it comes up, the camera turns to the Wheel, and once the Wheel is in the picture the card goes (after at least 3 s), so it no longer covers it. The camera keeps the Wheel framed.
- The camera no longer zooms out while it frames a landmark, so the Wheel and the ferry stay larger.

### Ride mode: the Wheel is in the picture when its card says so (merged, PR #20)
- On a phone the "Wheel of Brisbane · on your right" card came up while the Wheel was off the edge of the screen. Now, while a landmark's card is up, the camera turns round the ferry to bring the landmark into view on the side the card names, and pulls back a little so the card does not cover it.
- On a phone the title panel folds to one row (route, REPLAY and a chevron); the 1× / 4× switch and "Keep screen on" come back with a tap.

## 2026-12-20

### Ride mode: the camera stays over the river at a ferry stop (merged, PR #19)
- Docked at a city-side stop such as Riverside, the follow camera turned towards the shore and ended up inside the towers, hiding the ferry until it left. The ferry camera now looks along a longer stretch of the route (200 m behind to 300 m ahead), so it barely turns at a stop; buses are unchanged.
- The `?hud=1` readout now fits on a phone in one line, with the draw calls, triangles and quality tier after the frame rate.

### iPhone 13 Pro: 60 fps for 30 minutes
- The owner's 31-minute Ride 1 replay on the iPhone 13 Pro held 60 fps throughout and used 7 % of the battery; the phone stayed cool.

### Ride mode on a phone: the vehicle stays in view (merged, PR #17 and #18)
- On the iPhone the Ride view's title, state label, landmark card and trip sheet covered the vehicle. Now the title and the LIVE / ESTIMATED / STALE label share one row, a landmark card is one line, and the trip sheet starts folded (next stop, arrival with its range bar, early or late); its chevron opens the on-time track and the stop picker. Wider screens are unchanged.
- Keep-awake: Safari on the iPhone refused it when the Replay page opened, as it wants a tap first. After a refusal the next tap anywhere asks again, and a **Keep screen on** button says so.

### Ride mode M6.4 and M6.5 merged
- Both pull requests merged into `main` and deployed to GitHub Pages; the Replay page is live at https://stevensu04.github.io/brispulse/replay.html?trip=citycat-1 .

### Ride mode M6.5 — Replay page
- New **Replay page** on GitHub Pages (`replay.html?trip=citycat-1`): two recorded CityCat rides play in 3D at once, with no server to wake. Ride 2 shows a real gap in TransLink's feed. Every replay is labelled **REPLAY · recorded 2026-11-29**, and has a 1× / 4× switch.
- The screen stays on during a ride where the browser allows it (Safari on iPhone), asked again each time you come back to the page; on return the view jumps to where the vehicle is now.
- The Ride map credits TransLink's data.
- The README opens with Ride mode, the Replay link and three measured numbers.

### Ride mode M6.4 — Overlay and Story Bridge
- The Ride view now tells the rider what is happening: a large **LIVE / ESTIMATED / STALE** label (the vehicle turns translucent when the position is estimated), the next stop and stops left, the arrival time with a range bar that widens when reports stop, and an on-time track bar with the vehicle (solid dot), where it would be on time (hollow dot) and "+3 min late".
- Window-side cards: "Wheel of Brisbane · on your right", "Story Bridge · ahead", then "overhead".
- Choose your stop to get "2 stops to go" and "Your stop is next" banners while the page is open.
- Story Bridge stands over the river: a low-poly model built in code (2,484 triangles, 155 KB), replaceable by a Blender model.
- Fixed: at phone width the Map and Ride views ran under the bottom navigation bar.

## 2026-12-19

### Shape pack refreshes itself
- The daily smoke check had failed every day since 2 December: TransLink published a new schedule, the live site switched to it, and the route shape pack on GitHub Pages stayed on the 28 November schedule because the Pages workflow ran only on a push or by hand. The site itself was healthy throughout.
- The Pages workflow now also runs every 6 hours on a schedule, one run an hour before the smoke check, so the pack follows TransLink's schedule on its own.

## 2026-11-30

### Ride mode M6.3 — 3D scene
- New **Ride** view: a 3D camera follows one vehicle along its route over white-box building extrusions in fixed daytime light. Open it with the new **Ride** button in the map's vehicle details or on a running trip under Routes.
- The Wheel of Brisbane and its boarding pavilion (the owner's first two Blender models; the pavilion is 24 triangles, 3.6 KB) stand at South Bank. Each is merged into one draw call and warmed up off screen at load, and the pavilion covers the map's canopy footprints under the Wheel.
- The followed CityCat is a low-poly model built in code; a bus ride shows a simple bus.
- The view drops to a 2D map with the vehicle followed when the device is too slow, the 3D layer cannot start or the map tiles fail.
- three.js loads only when a ride opens (169 kB gzipped); the rest of the app is unchanged in size.
- The Pages workflow also publishes `landmarks/` (the models and their manifest).

## 2026-11-29

### Ride mode M6.1 — Backend and data pipeline (in review)
- Each trip's route shape ID is now kept in memory (spike S1), and start-up got about 3 s faster on the free host because the trips file is read more cheaply.
- The trip endpoint gained fields for the Ride view, all nullable and none of the old ones changed: the trip's vehicle position, each stop's position and timetabled times, the stop just passed, the shape ID and the static schedule version.
- New script `python -m brispulse.tools.build_shape_pack` writes every TransLink route shape to `shapes.json` (5.1 MB, 0.6 MB gzipped).
- New `Pages` workflow: the only writer to GitHub Pages, deploying `shapes.json` from `main`. Its first run replaces the spike S3/S4 device-test page.
- The daily smoke check also fails when the published shape pack does not match the live schedule.
- The content security policy allows the web app to fetch from the project's GitHub Pages site.

## 2026-11-17

### M5 — Production readiness
- Security and caching headers on every response, including a content security policy that allows only this site and the map tiles.
- Dependency audit: no known vulnerabilities in either the Python or the Node dependencies; a weekly workflow repeats it.
- Frontend linter in CI (TypeScript, React hooks, strict accessibility rules). It found a ref being written during render in the map view; fixed.
- Accessibility: an axe-core audit of every screen in both themes and at phone width found four problems, all fixed: delay text below 4.5:1 contrast in the light theme (darker text colours added; bars and dots keep the brighter ones), a skipped heading level on the alerts page, a sideways-scrolling table that keyboard users could not reach, and a brief flash of the wrong theme on reload (a small script now applies the saved theme before the page paints). Structural axe checks now run in CI.
- Smoke check (`python -m brispulse.smoke URL`) that waits for a sleeping host and checks the process, web app, headers, feeds and data; it runs daily against the live site.
- Operations notes in `DEPLOY.md`.
- iCloud Drive duplicate files (such as `App 2.tsx`) are now ignored by git.

### M4 — Live analytics (reduced by Amendment 1)
- New endpoint `/api/v1/analytics/now`: routes with the most late running trips, and active alerts by effect, by cause and by most-named route. Counts for the present moment only.
- Shown on the overview as "Where the delays are now" and "Active alerts by effect".
- Published as a metric definition ("Late trips by route") with its limits.

### Real wake-up time measured on Render
- After an idle spell, the first request was answered in 23 s and all feeds were live 35 s after it: about half the earlier estimate of one to two minutes. One measurement.

### Deployed to Render (live-only first release)
- Merged `m2-data-pipeline` into `main` through pull request #1, after rewriting the merge commit's author to the owner's gmail identity (see the roadmap for the GitHub email note).
- Created the Render Blueprint from `main`: one Docker web service on the Free instance type, Singapore region, health check on `/healthz`.
- Live at https://brispulse.onrender.com. Checked after the first deploy: `/healthz` ok, all three feeds `live`, about 995 vehicles on the map.
- Still to measure: the real wake-up time after 15 minutes of idle time.

### Host chosen: Render free web service (deployment config added)
- Chosen because it is the only option read on 2026-11-16 that is free without a trial limit, runs a Docker image, and has no database requirement for the live-only release. Per Render's docs (blueprint spec, free page): 0.1 CPU and 512 MB, 750 free instance hours a month, spins down after 15 minutes without inbound traffic, Singapore region available.
- Added `render.yaml` (a Blueprint: Docker web service, free plan, Singapore, health check on `/healthz`, redeploy on every commit to `main`) and `DEPLOY.md`.
- Measured locally with the image limited to Render's free CPU and memory: web server up after 17 s, timetable loaded after 43 s, live data after 46 s, 110 MiB of memory. Add Render's own wake-up of about a minute: a first visit after an idle spell waits one to two minutes.
- Done later the same day: the account and the first deploy (see above).
- Not verified: Render's build limits for free Docker services, and whether its health check tolerates the 17 s start-up; neither is stated in the pages read.

### M3 — Web app (Fable 5.2)
- Added the dashboard in `frontend/`: overview, live map, routes and route detail, trip detail, alerts, and an about page with the metric definitions. React, TypeScript, Vite; MapLibre for the map.
- The backend now serves the built web app, so one container is the whole product. The Docker image builds both.
- Interface rules: an unknown value is shown as "Unavailable" with the API's reason, never as zero; freshness is shown on every data view as an icon and a word; delay is written in words and described as a prediction.
- A "waking up" screen for hosts that sleep, shown while requests are being retried.
- Light and dark themes; phone and desktop layouts.
- The web app's types are generated from `backend/openapi.json`; a backend test and a CI step fail if the API, that file or the types disagree.
- Decisions: basemap tiles from OpenFreeMap (free, no key, attribution shown; closes Architecture W11); TypeScript pinned to 5.9 because the API type generator needs the TypeScript 5 compiler API; a hand-written hash router instead of a routing library; plain CSS with design tokens.
- Found and fixed while checking in a browser: the map had zero height because the map library's own CSS overrode the layout; vehicle dots were too small to tap, so a tap now selects the nearest vehicle within a 44 px area; the freshness line quoted the age of the slowest feed (alerts) instead of the vehicle feed; the waking-up screen did not appear during retries.
- Tests: 29 frontend, 385 backend.

## 2026-11-16

### Scope change — live-only first release (owner's decision)
- After comparing hosting costs, the product owner decided not to pay for hosting. The first release is a live dashboard on a free host; stored history, trends, daily route statistics and real-time coverage are out of it. Recorded as Amendment 1 in the Master Plan and as Architecture §19.
- Added a live-only mode: with no `DATABASE_URL` the service runs without any database. It reads the schedule straight from TransLink's zip at start-up (only the three small files it needs), keeps everything in memory and stores nothing.
- The service now starts answering at once and reports that it is loading; the collector begins polling as soon as the schedule is in memory instead of a full interval later.
- `/api/v1/status` reports `history_enabled`; coverage in the overview is `null` with a note when no history is kept.
- The container honours a `PORT` variable set by the host.
- The history code from M2.5 is unchanged, tested and off; configuring a database turns it on.
- Measured against live TransLink: all three feeds live 12.4 s after the process starts, about 150 MB of memory.
- Tests: 382 in total.
- Hosting prices read from the vendors' pages on 2026-11-16, for the record: Railway Hobby US$5/month including US$5 of usage (no Australian region); DigitalOcean 1 GB Droplet US$6/month (Sydney available); Fly.io shared-cpu-1x 512 MB US$3.69/month at its base region with a 1.269 multiplier in Sydney, managed Postgres from US$38/month, invoices under US$5 waived. Render's prices could not be read from its page.

### M2.5 — History (Fable 5.2)
- Four new tables: `trip_record` (one row per trip per service day, summarising its delay observations), `network_sample` (network state every five minutes, per mode), `alert_record` (each alert's content and when it was seen; reworded alerts get a new row) and `route_day_stats` (per-route daily rollup).
- The unit for route statistics is the trip: each trip contributes its own median delay, and only if it was observed at least three times. Percentiles need at least five trips.
- Real-time coverage (scheduled trips in progress that have live data) is computed with each network sample and shown in `/api/v1/overview`. The schedule lookup handles service days that run past midnight and calendar exceptions.
- Data too old to trust is not written as history: a stale feed leaves its figures empty for that sample. History has gaps where collection had gaps.
- A trip counts as finished once ten minutes of newer data have been seen without it, judged against the data's own timestamps rather than the clock, so an interruption in collection (such as the laptop sleeping in the M2.3 run) does not close trips that are still running.
- On shutdown, in-flight trips are written with their observations; on start-up they are resumed. If the database is unreachable, trip summaries are held and retried.
- Hourly maintenance rolls up closed service days and applies retention (30 days for the fetch log; 35 days for trip records, deleted only once their day has been rolled up).
- Tests: 365 in total. Verified against live data, including a stop-and-restart and a trial rollup; details in the roadmap.
- Not done: analytics endpoints over the stored history (planned for M4), and any accumulated history, which needs the service to stay running.

### M2.4 — Live API (Fable 5.2)
- Added the read-only JSON API under `/api/v1`: `status`, `overview`, `vehicles`, `routes`, `routes/{id}`, `trips/{id}`, `alerts`, `meta/metrics`, with generated OpenAPI documentation at `/docs`.
- One envelope for every response (`data` and `meta`), one shape for every error. `meta` states how fresh each underlying feed is. Unavailable values are `null` with a note, never `0` or an empty list; a real zero is only reported when live data supports it.
- Delay summaries use the running-trip population, nearest-rank median and 90th percentile, and counts early, within band and late. Implausible delays are excluded and counted. Fewer than five trips gives counts but no percentiles.
- Live endpoints read only from memory, so they keep working if the database is down. Responses carry `Cache-Control` and a weak `ETag`; large responses are gzip-compressed.
- Tests: 306 in total. Every endpoint is validated strictly against its schema in four conditions (live, nothing fetched, everything too old, vehicles only).
- Found by running against live data and fixed: a running trip could show no vehicle ID when its trip update named none; and the alert label "planned" was renamed "planned works" because other alerts are not necessarily incidents (see the roadmap).
- Rate limiting is deferred to the hosting decision. Analytics endpoints and real-time coverage wait for M2.5, which stores history.

### M2.3 — Real-time collector (Fable 5.2)
- The running service now polls TransLink's three GTFS-Realtime feeds, validates every record against the static schedule, keeps the current picture in memory and writes one row per fetch to a new `feed_fetch` table.
- Validation rules cover each hazard found in discovery: stale and long-silent vehicles, positions outside South East Queensland, future timestamps, records that do not match the schedule, delays beyond an hour, cancelled and replacement trips, alerts with several active periods or unknown stops.
- "Running trip" is defined in one place (`realtime/populations.py`): matched to the schedule, not cancelled, scheduled start passed, and a fresh vehicle reporting. On the saved morning snapshots it gives 1,222 and 1,068 running trips, the same as the M1 probe; on the third it gives 994 against the probe's 992, because the probe mishandled two trips that had both a fresh and a stale vehicle record.
- A failed or unusable response never replaces good data; the previous snapshot stays and its freshness state degrades with age.
- The service imports the static schedule by itself at start-up and every six hours, in a subprocess.
- Tests: 204 in total, including a 176 kB sample of real TransLink data (attributed in `backend/tests/fixtures/README.md`).
- Live run: 4 h 20 min on a laptop, 567 fetches, none failed. The laptop slept for about 1 h 36 min in the middle, which shows as gaps in the log. The planned 24-hour run is still outstanding. Details in the roadmap.
- Not yet user-visible: there is still no API or web page showing this data (M2.4, M3).

### M2.1 and M2.2 — Backend skeleton and static importer (Fable 5.2)
First application code, on branch `m2-data-pipeline`.
- Backend project: FastAPI app with a liveness probe, settings, PostgreSQL models and the first Alembic migration, Docker image, local `docker-compose` database, GitHub Actions CI (lint, format, type check, tests against PostgreSQL, container build).
- Static GTFS importer (`python -m brispulse.gtfs_static`): checks TransLink for a new file, downloads it, validates every row, reduces 4.67 million stop-time rows to one span per trip, and loads the result as a new version in a single transaction. Refuses empty or sharply smaller feeds; keeps the last three versions.
- Verified against the live file: counts match M0 exactly, and an SQL query for "scheduled trips in progress" reproduces the M0 and M1 probe results (1,243 at 08:41, 1,029 at 09:17).
- Deviations from the approved architecture, both small:
  - **`httpx2` instead of `httpx`.** The installed Starlette deprecates `httpx` for its test client and names `httpx2` (same author, same API) as the replacement. Using one HTTP library throughout avoids carrying both.
  - **Flat package layout** (`backend/brispulse/`, no `src/`), because macOS ignores editable-install files in cloud-synced folders.

### M1 — Post-approval review (Fable 5.2)
- Added a third live snapshot (09:17 AEST) to the architecture's validation section; figures were consistent with the first two.
- Added a self-review of weaknesses and gaps (no database backup plan, no notification when the collector stops, unspecified rate limiting, undecided map tiles) and a list of what is preserved from the original concept.

### M1 — Architecture approved
- The product owner approved the architecture: FastAPI + PostgreSQL, a single always-on process, the starting metric thresholds, the candidate features and the monorepo layout.
- Left open: hosting and budget (A5), and contacting TransLink (A6).

### M1 — Architecture proposed (Fable 5.2)
- Added `BRISPULSE-ARCHITECTURE.md`.
- Added `BRISPULSE-IMPLEMENTATION-ROADMAP.md`, this changelog and a README.
- Added probes `m1_verify.py`, `m1_population.py`, `m1_static_cost.py`.
- Corrections to M0 findings, from a second live snapshot (09:03 AEST):
  - Delay statistics must exclude trips that have not started: those without a vehicle report zero delay about 95 % of the time, and those with a waiting vehicle report large negative values. Among running trips the median predicted next-stop delay was 118 s in both snapshots.
  - `REPLACEMENT` trips were all rail and behave like running trips.
  - One `CANCELED` trip was observed.
  - The Python TLS failure was a missing CA bundle in the local Python build, not a TransLink problem.
  - `If-Modified-Since` yields `304`; `If-None-Match` is ignored.

### M0 — Technical discovery completed (Sonnet 5.5)
- Added the five discovery documents and four probe scripts.
- Recorded that no BrisPulse code exists; the project was a concept only (confirmed by the owner).
- Repository created and published.

### Project start
- Added `BRISPULSE-MASTER-PLAN.md` (v1.0).
