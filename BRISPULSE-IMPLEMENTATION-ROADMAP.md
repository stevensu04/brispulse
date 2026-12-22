# BrisPulse — Implementation Roadmap

The single record of actual progress. The product vision lives in the [Master Plan](BRISPULSE-MASTER-PLAN.md); the technical design in the [Architecture](BRISPULSE-ARCHITECTURE.md); notable changes in the [Changelog](BRISPULSE-CHANGELOG.md). Any model or developer working on BrisPulse updates **this** file rather than keeping a separate roadmap.

**Last updated:** 2026-12-21

## Status at a glance

| Milestone | Status | Notes |
| --- | --- | --- |
| M0 Technical Discovery | **Done** (2026-11-16) | Five discovery documents and probe scripts |
| M1 Architecture Validation | **Done** (approved 2026-11-16) | [Architecture](BRISPULSE-ARCHITECTURE.md) §13 records the decisions; hosting (A5) and TransLink contact (A6) remain open |
| M2 Data Pipeline and Backend | **Done for the first release** — M2.1 to M2.6; merged to `main` 2026-11-17 | Deployed at https://brispulse.onrender.com. Real wake-up on Render measured: 23 s to first answer, 35 s to live data |
| M3 Mobility Monitoring Dashboard | **Done and deployed** (2026-11-17) | Overview, live map, routes, trips, alerts, about. See the limits listed under M3 |
| M4 Mobility Analytics | **Done, reduced** (2026-11-17) | Live analytics endpoint and "where the delays are now" on the overview. Trends and daily route statistics stay out: they need stored history (Amendment 1) |
| M5 Production Readiness and Deployment | **Done** (2026-11-17) | Security headers, dependency audit, frontend linter, accessibility audit, daily smoke check, operations notes. Limits listed under M5 |
| M6-M8 Ride mode (3D ride-along, Brisbane character, Greater Brisbane) | **M6 in progress** (2026-11-29) | Design in the [Ride Mode Design Plan](BRISPULSE-RIDE-MODE-DESIGN.md); M6 is a CityCat vertical slice with a Replay page. **Phase 0 done (2026-11-29): GO**, with the plan corrected from the results. **M6.1 (backend and data pipeline) merged** 2026-11-29; **M6.2 (pure logic) merged** 2026-11-30; **M6.3 (3D scene) merged** 2026-11-30; **M6.4 (overlay and Story Bridge) merged** 2026-12-20; **M6.5 (Replay page, Wake Lock, README) merged** 2026-12-20; phone layout follow-up merged 2026-12-20 (PR #17, #18). **iPhone 13 Pro 30-minute replay: 60 fps, PASS** (2026-12-20); the camera fix for docked ferries it found merged 2026-12-21 (PR #19); framing the Wheel while its card is up and a foldable title panel on a phone merged 2026-12-21 (PR #20); the card as a heads-up that goes once the Wheel is on screen merged 2026-12-21 (PR #21). **Story Bridge remodelled in Blender** (2026-12-22, pull request open). **iPhone 13 Pro checks after PR #21 (2026-12-21): Wheel heads-up, Story Bridge cards, keep-awake and draw calls all PASS.** Left for M6 to be done: the cold-start check, an iPhone 18 Pro smoke test, memory, one real ride and the demo video |

**What exists in code:** the backend skeleton, the static GTFS importer and the real-time collector (fetch, validation, freshness rules, fetch log), with tests. It also serves the live data through a JSON API (`/api/v1`) and records history (per-trip delay summaries, five-minute network samples with real-time coverage, alert history, daily per-route rollups). It now has a web app (overview, live map, routes, trips, alerts, about) served by the same container, and live analytics for the present moment (`/api/v1/analytics/now`). **Deployed:** live-only at https://brispulse.onrender.com from `main`, which includes M4 and M5 (PR #2, merged 2026-11-17). The history code is in the repository but switched off in that deployment.

**Status check (2026-11-29):** the live site answered after waking (API endpoints return `503 schedule_not_loaded` for the first few seconds while the schedule loads, then 200), served the M4 analytics endpoint and the M5 security headers. The daily `Smoke check (live site)` workflow passed every day from 2026-11-22 to 2026-11-28, and the weekly `Dependency audit` passed on 2026-11-23.

**Scope change (owner's decision, 2026-11-16):** the first release is a live-only dashboard on free hosting, with no stored history. The service runs without a database in that mode. The history code stays in the repository, tested and switched off. See Architecture §19 and Amendment 1 in the Master Plan.

## M0 — Technical Discovery (done)
- [x] Audit of the existing implementation: none exists; BrisPulse was a concept
- [x] TransLink data sources verified live (static GTFS and three GTFS-Realtime feeds)
- [x] Metric feasibility assessed
- [x] MVP requirements proposed
- [x] Handoff written

## M1 — Architecture Validation (done)
- [x] M0 findings re-checked on a second live snapshot; corrections recorded (Architecture §2)
- [x] Open hypotheses tested: future-trip delay bias, replacement trips, TLS failure, static processing cost
- [x] Process model, stack, storage, data model, API contract, freshness and failure rules defined
- [x] Metric definitions revised
- [x] Owner approval of A1–A4 and A7 (2026-11-16): FastAPI + PostgreSQL, single process, starting thresholds, candidate features, monorepo layout
- [x] A5 Hosting and budget — decided 2026-11-16: no paid hosting; live-only release on a free host
- [ ] A6 Contact TransLink — **open, owner action** (needed before public launch)

## M2 — Data Pipeline and Backend (done for the first release; detail in Architecture §14)
- [x] M2.1 Project skeleton, CI, container, migrations (2026-11-16)
- [x] M2.2 Static importer (2026-11-16). Verified against the live TransLink file: 553 routes, 13,125 stops, 173,183 trips, no rejected rows; version switch, rollback retention and failure cases covered by tests
- [x] M2.3 Collector with validation and freshness — code and tests (2026-11-16). Verified on real data: the three saved morning snapshots and a short live run
- [ ] M2.3 24-hour live run against TransLink — **not done**; needs the service left running for a day, then a review of `feed_fetch`
- [x] M2.4 Live API (2026-11-16): `status`, `overview`, `vehicles`, `routes`, `trips`, `alerts`, `meta/metrics`. Contract tests against the published schemas in four data conditions; "null, never zero" proven by tests; checked against live TransLink data
- [x] M2.5 Aggregator and history tables (2026-11-16): `trip_record`, `network_sample`, `alert_record`, `route_day_stats`; hourly rollup of closed service days and retention; real-time coverage in `/api/v1/overview`. Verified on live data, including a stop-and-restart
- [x] Live-only mode (2026-11-16): the service runs with no database, reading the schedule straight from TransLink. Verified live: HTTP in 1.6 s, schedule in 10.9 s, all feeds live 12.4 s after start; about 150 MB of memory. The Docker image also ran within a 256 MB memory limit (106 MiB used)
- [x] M2.6 Deployed live-only on Render's free web service (2026-11-17): https://brispulse.onrender.com, from `main` commit `bcd9943`. Health check, status and map checked on the live site
- [x] Measured the real wake-up time on Render (2026-11-17 22:22, after an idle spell): first answer after 23 s, all feeds live 35 s after the first request
- [ ] ~~24-hour live run, one-week data review, database backups~~ — not applicable to a live-only release (Architecture §19.5)

### Measurements from M2.2 (one run, local machine)
- Full import of the live file, including the 43 MB download: 32 s, about 240 MB peak memory.
- One imported version occupies about 50 MB in PostgreSQL (the `trip` table is 41 MB). Keeping three versions is about 150 MB; revisit the "keep 3" rule if the hosted database is small.

### Measurements from M2.3 (one live run, local laptop, Monday 2026-11-16, 12:54-17:14 AEST)
- 567 fetches, none failed, no record rejected, no anomaly flagged. One conditional request was answered `304 Not Modified`.
- **The laptop slept from 14:07 to 15:43** (confirmed in the system power log), so collection has gaps of up to 69 minutes there. The collector resumed by itself on wake. While the machine was awake (about 2 h 40 min in total) every poll ran on schedule: 30 s, 60 s and 120 s exactly.
- Data was 6-36 s old when fetched (average 10-15 s), inside the 90 s "live" limit.
- A fetch plus validation took 0.5-0.8 s on average; the slowest was 5.4 s.
- Feed sizes moved with the time of day: 989-1,694 vehicles, 1,611-2,842 trip updates, 57-88 alerts (largest in the 16:00-17:00 peak).
- The service used 92-100 MB of memory, with no growth over 4 h 20 min.
- The fetch log took about 0.44 kB per row: roughly 2 MB a day, or 65 MB for the planned 30 days.
- **This is not the 24-hour run.** It covers a weekday afternoon only, and a laptop that sleeps cannot do the 24-hour run; that needs an always-on machine (hosting decision A5) or a computer kept awake.

### Measurements from M2.4 (live, local machine, Monday 2026-11-16 about 17:30 AEST, evening peak)
- 1,584 fresh vehicles, 1,252 running trips; predicted delay median 99 s, 90th percentile 609 s.
- Largest response: the full vehicle list, 695 kB of JSON (98 kB compressed), built in about 20 ms. Other endpoints answered in 1-7 ms.
- Service memory rose to about 140 MB (from about 95 MB in M2.3) now that route, stop and trip names are held in memory.
- **Finding:** in the evening 34 of 61 active alerts were not construction or maintenance, and several of those were planned timetable changes filed under "other cause". The morning observation that alerts are mostly planned works does not hold all day, and the cause field cannot separate incidents from planned changes. The API therefore labels only "planned works" and makes no claim about the rest.

### Measurements from M2.5 (live, local machine, Monday 2026-11-16, 19:16-19:33 AEST, evening off-peak)
The five-minute tick was shortened to one minute for this test, to see several cycles quickly.
- 14 network samples over 14 minutes, every feed live throughout. About 670-715 fresh vehicles and 530-580 running trips.
- **Real-time coverage:** of 554-632 scheduled trips in progress, 91-92 % had a trip update and 88-91 % a fresh vehicle. This matches the 92-93 % and 91-92 % measured by hand in the morning.
- 746 trips recorded in 13 minutes; 48 had finished. The stored rows obeyed the design: a finished trip never keeps its raw observations, a running one always does.
- **Restart:** the service was stopped and started again. 673 in-flight trips were resumed; 493 of them went on to gain observations, each with its earlier observations intact; none lost any.
- **Rollup:** a trial run over the day's records (not saved, because the service day was not over) reduced 691 eligible trips to 247 routes in 58 ms; 42 routes had enough trips for percentiles.
- Storage after 13 minutes: `trip_record` 496 kB for 746 rows (about 0.66 kB per row while raw observations are attached). At roughly 20,000 trips a day that is on the order of 10 MB a day, and about 350 MB for 35 days. **This is an extrapolation from 13 minutes and needs a real day to confirm**; if it holds, shorten the 35-day retention on a small database.
- Service memory: about 100 MB.

## M3 — Mobility Monitoring Dashboard (done and deployed, 2026-11-17)
- [x] React + TypeScript web app in `frontend/`, served by the backend container
- [x] Overview: vehicles reporting, running trips, median predicted delay, active alerts, delay bands, by-mode table
- [x] Live map of vehicle positions, coloured by delay band, with mode filter and a detail panel showing the trip's next stops
- [x] Routes list (search, mode filter) and route detail (running trips, alerts); trip detail
- [x] Alerts list
- [x] About page: metric definitions and attribution, read from the API
- [x] Loading, waking-up, unavailable, error and empty states; freshness shown on every data view
- [x] Light and dark themes; phone (375 px) and desktop (1280 px) layouts checked in a browser
- [x] API types generated from the backend's OpenAPI document; CI fails if they drift

**Acceptance (Master Plan §8, M3):** the app uses only the real API; nothing is mocked or fabricated; loading, empty and error states exist; responsive behaviour and freshness display were checked against live TransLink data.

**Measured (local, live data, 2026-11-17):** the full container was live 5.6 s after start and used 114 MiB with a 256 MB limit. JavaScript: 91 kB compressed for the app, plus 292 kB for the map, loaded only when the map is opened. 29 frontend tests, 385 backend tests.

**Known limits:**
- The map itself has no automated test (it needs WebGL); it was checked by hand. The other views have component tests.
- Vehicles on the map cannot be selected by keyboard. The same information is reachable as text under Routes.
- No end-to-end browser test in CI (the frontend linter and automated accessibility checks were added in M5).
- The basemap comes from OpenFreeMap, a free third-party service with no guarantee.
- The "waking up" screen is covered by a test; on the live site the wait it covers was measured at about half a minute.

## M4 — Mobility Analytics (done, reduced, 2026-11-17)
Reduced by Amendment 1: only figures that need no stored history.
- [x] Active vehicle and alert statistics (already in `/api/v1/overview` since M2.4)
- [x] Reported delay summaries: median, 90th percentile, early / within band / late (since M2.4)
- [x] New `/api/v1/analytics/now`: routes with the most late running trips (counts, worst delay) and active alerts by effect, by cause and by most-named route
- [x] Shown on the overview as "Where the delays are now" and "Active alerts by effect", each linking to the route
- [x] Metric definition "Late trips by route" published under `/api/v1/meta/metrics` and on the About page
- [ ] ~~Historical trends, daily route statistics~~ — out of the first release: they need stored history

**Acceptance (Master Plan §8, M4):** each metric has a documented definition; all are computed from live TransLink data; nothing historical is shown, so nothing incomplete is presented as a trend. Tests: 7 backend tests for the endpoint, 4 frontend tests for the view.

## M5 — Production Readiness (done, 2026-11-17)
- [x] Security headers on every response: content security policy (this site plus the map tiles only), no-sniff, referrer policy, HSTS, permissions policy; tested
- [x] Caching: hashed web-app files cached for a year, the page itself revalidated; tested
- [x] Dependency audit: `npm audit` and `pip-audit` found no known vulnerabilities (2026-11-17); repeated weekly by the `Dependency audit` workflow
- [x] Frontend linter (ESLint with TypeScript, React hooks and strict accessibility rules) in CI; it found one real bug (a ref written during render in the map), fixed
- [x] Accessibility audit with axe-core in a real browser, every screen, light and dark themes, desktop and phone width. Found and fixed: delay text below 4.5:1 contrast in the light theme, a skipped heading level on the alerts page, a scrollable table unreachable by keyboard at phone width, and a flash of the wrong theme on reload. After the fixes: no violations. Structural axe checks now run in CI on every screen
- [x] Smoke check `python -m brispulse.smoke URL`, run daily against the live site by the `Smoke check (live site)` workflow
- [x] Operations notes in `DEPLOY.md`

**Acceptance (Master Plan §8, M5):** production build succeeds; critical tests pass (backend 407, frontend 38); deployment verified; environment variables documented (none required); external data failures handled; known limitations documented.

**Known limits:**
- No end-to-end browser test in CI. The map is checked by hand and by the smoke check's data checks, not by an automated browser.
- No rate limiting (Architecture W10).
- The daily smoke check means an outage can go unnoticed for up to a day.
- Colour contrast is checked in a real browser, not in CI (jsdom has no layout).

## Ride mode Phase 0 — Spikes (done, 2026-11-29): GO
The six spikes in the [Ride Mode Design Plan](BRISPULSE-RIDE-MODE-DESIGN.md) §6 checked its assumptions before M6. Each code spike is a draft pull request kept as the record (not merged); the device tests were run by the owner on both phones. The plan was corrected from these results on the same day.

| Spike | Result | Key numbers | Record |
| --- | --- | --- | --- |
| S1 `shape_id` on the server | **GO** | +7.5 MiB memory (limit 30 MB). Start-up 2.8-3.2 s *faster* on 0.1 CPU / 512 MB (Docker, real image, 5 cold starts), because the `trips.txt` loop was rewritten with `csv.reader`. 414 backend tests pass | Draft PR #7 (code to fold into M6.1) |
| S2 Feed recording and estimator replay | **GO for CityCats, with two estimator changes** | 1 hour, 13 trips (6 CityCat, 7 bus), Sunday 16:36-17:36. CityCat error median / p90: 30.5 / 131 m as written; **28.5 / 90.4 m** with the changes (target 40 / 120 m). Buses 56.5 / 169 m under every variant, so bus targets become median ≤ 60 m, p90 ≤ 180 m, recorded, not a gate. Each vehicle reports about every 30 s; report lag median 26 s, p90 36 s, max 56 s. CityCat Wheel → Story Bridge 17.7-18.1 min; "overhead" card 19-27 s. A real 265 s feed gap was recorded. 3D ghost: dropped (overlaps the vehicle a third of the time, hidden or under 5 px half the time) | Draft PR #8 (TypeScript estimator with 11 tests; 1.9 MB of recordings) |
| S3 3D layer on the phones | **GO** | 10-minute stress run along the river, OpenFreeMap extrusions (up to 16,504 building parts on screen) plus the Wheel and a 20,000-triangle test landmark. **iPhone 13 Pro: median 60.0, minimum 58.9 fps**, 1 frame over 50 ms in 35,939. iPhone 18 Pro: median 60.0, minimum 58.9 fps, 2 frames over 50 ms. The one long frame on each phone (196 / 203 ms) came when the 20,000-triangle model first appeared: a first-upload cost, to be avoided by warming models up at load. **30 minutes warm on the iPhone 13 Pro** (2026-11-29 22:46-23:16, Safari 26.6.1): **median 60.0, minimum 59.6 fps** over 10-s samples, mean 59.9; 1 frame over 50 ms in 107,865 (worst 65 ms); up to 16,504 building parts; no interruptions and no thermal slowdown; the phone got only slightly warm (owner's observation, not measured) | Draft PR #9 (test page on GitHub Pages) |
| S4 Wake Lock in a Safari tab | **GO** | Both phones: the lock was granted, released when the page was hidden and **re-acquired 3 times out of 3** within 20-70 ms of returning (screen lock and app switch), 0 failures; the screen stayed on for 66-100 s after each return with Auto-Lock at 30 s. Safari stopped running the page entirely while hidden (14-186 s), confirming the need to re-synchronise on return. **30-minute hold on the iPhone 13 Pro: PASS** (2026-11-29, Safari 26.6.1, Auto-Lock 30 s): longest continuous hold 43:23, re-acquired 6 times out of 6 after the page was hidden, 0 failures | Draft PR #9 |
| S5 Footprints under landmarks | **GO only with the fallback** | The ID filter hides a footprint that is a feature of its own (the Wheel's ticket office, `5895336052`), and nothing else. But OpenFreeMap merges same-attribute buildings in a z14 tile into one feature, so most footprints share an ID with hundreds of other buildings and cannot be hidden. Fallback: the models cover the footprints. The Wheel needs a boarding pavilion of about 32 × 30 m, at least 5.5 m tall; nothing stands under Story Bridge's river span | Draft PR #6 (duplicate run #5 closed) |
| S6 Blender first model | **GO** | The owner's Wheel of Brisbane: 1,028 triangles (limit 15,000), 76 KB uncompressed `.glb` (limit 300 KB after compression), one material, 5 meshes; placed correctly at South Bank beside Clem Jones Promenade and the Neville Bonner Bridge landing on both phones | Model kept outside the repository; copied into PR #9 for S3 |

**Follow-ups carried into M6:** fold S1's change into M6.1; build M6.2's estimator from S2's prototype with its two changes and the off-route rule; merge the Wheel's 5 meshes into one draw call and warm models up at load (M6.3); add the boarding pavilion to the Wheel model; record replays on a machine that cannot sleep (the recorder lost 7 minutes to a closed lid).

## Ride mode M6.1 — Backend and data pipeline (merged 2026-11-29)
The first of M6's five pull requests (design plan §6). Nothing visible changes in the web app yet: it prepares the data the Ride view (M6.2-M6.3) reads.
- [x] Spike S1 folded in: each trip's `shape_id` kept in the live-only reference, shape IDs interned, the `trips.txt` loop rewritten with `csv.reader` (+7.5 MiB, start-up 2.8-3.2 s faster on 0.1 CPU, measured in S1)
- [x] `GET /api/v1/trips/{trip_id}` extended with nullable fields, none of the existing ones changed: `vehicle` (ID, lat, lon, `reported_at`, `fresh`), `lat`/`lon` and `scheduled_arrival_time`/`scheduled_departure_time` on each stop, `realtime.passed_stop` (the stop just passed, with its scheduled times, for the on-time position when a vehicle runs early, §4.4), `shape_id`, and `static_version` (the same `version_id` that `/api/v1/status` reports). OpenAPI document and the web app's generated types regenerated; the trip panel is unchanged
- [x] Content Security Policy: `connect-src` also allows `https://stevensu04.github.io`
- [x] Shape packing script `python -m brispulse.tools.build_shape_pack`: downloads the static GTFS the way the backend does and writes every shape to `shapes.json` as an encoded polyline, with `version` computed by the same function as the backend's `version_id`
- [x] `.github/workflows/pages.yml`, the single GitHub Pages writer (§4.8): on push to `main` and by hand, builds `dist-pages/` (`shapes.json` and an index page, with marked places for the Replay page, landmarks and manifest), uploads and deploys it, then checks that `shapes.json` answers. It deploys only from `main`
- [x] Daily smoke check: a second step compares the published `shapes.json` `version` with `/api/v1/status` and fails, saying what to do, on a mismatch or a missing pack (`python -m brispulse.smoke URL --shape-pack PACK_URL`)

**How the stop just passed is known without a timetable:** TransLink drops a stop from a trip's update once the vehicle has left it, and the live-only service never reads `stop_times.txt`. So when a new TripUpdates snapshot arrives, the leading stops that disappeared since the previous one are noticed and the last of them is kept on the trip with its final prediction. Scheduled times are the predicted time minus its delay, as GTFS-Realtime defines them (in the 2026-11-16 fixture all 4,449 stop events carried both). Only trips still in the feed keep a passed stop, one each, so nothing accumulates (Architecture §19 holds).

**Measured (local machine, live TransLink data, 2026-11-29):**
- Shape pack from the schedule published 2026-11-28 15:57 UTC: **2,922 shapes, 1,551,711 points, 5,098,789 bytes raw (4.9 MiB), 607,098 bytes gzipped**. Its `version` (1795881433) equalled the `version_id` reported by the live site at https://brispulse.onrender.com. Build: 18.4 s including the download, 3.0 s of CPU, peak memory 437 MiB (fine on a GitHub runner; it never runs on Render).
- Extended trip response for the 9 CityCat and ferry trips running at the time: **1.9-4.8 kB raw, 0.7-1.2 kB gzipped** (2-10 upcoming stops), `Cache-Control: public, max-age=10`. Polling it every 15 s for 30 minutes is about 0.1-0.15 MB gzipped, against about 12 MB for polling the full vehicle list. Every trip's `shape_id` was present in the pack.
- `passed_stop` seen live within a few minutes: a downstream-bound F1 CityCat reported Howard Smith Wharves (stop sequence 8) as just passed, scheduled 22:55:00 and last predicted 22:56:40, with Riverside (sequence 9) as its next stop.
- Tests: backend 463 (56 more than M5's 407: 7 from S1, 49 new), frontend 38. `ruff`, `mypy --strict`, ESLint and the TypeScript check pass.

**Known limits:**
- `passed_stop` lives in the server's memory, so it is `null` after every cold start until the trip's next stop is dropped from the feed (trip updates are polled every 60 s). The Ride view must work without it (M6.2), as the design already requires for trips with missing data.
- A scheduled time is `null` when TransLink sends a predicted time without a delay.
- The version check only means something in the live-only deployment. With a database, `version_id` is a row ID and `trip_shapes` is left empty, so `shape_id` is `null` there (noted in `meta.notes`).
- "`shapes.json` answers 200 on GitHub Pages after two pushes in a row" and the CORS header from GitHub Pages (§4.5, assumed `Access-Control-Allow-Origin: *`) can only be checked once this is merged and deployed; GitHub Pages caches files for 10 minutes.
- Merging deploys GitHub Pages from `main` and **replaces the spike S3/S4 device-test page** at the site root. Its device tests are complete, so nothing is lost.
- **Fixed 2026-12-19:** the Pages workflow ran only on a push or by hand, so the shape pack stayed on the 28 November schedule after TransLink published new ones from 2 December, and the daily smoke check failed every day from 2 to 18 December (the site itself passed every other check; live `static_version` 1797524009 against the pack's 1795881433 on 18 December). The workflow now also runs every 6 hours on a schedule, one run an hour before the smoke check.

## Ride mode M6.2 — Pure logic (merged 2026-11-30)
The second of M6's five pull requests (design plan §6). TypeScript in `frontend/src/ride/`, with no map, three.js or UI: nothing in the web app imports it yet (M6.3 does). Built from spike S2's prototype (draft PR #8), moved into the product.
- [x] **Data-source interface** (`source.ts`) with two implementations. **Live** (`liveSource.ts`) polls the extended `GET /api/v1/trips/{trip_id}` every 15 s through the existing API client and generated types, keeps the last good snapshot through errors, 404s and empty answers, and backs off while the server wakes (2, 4, 8, then 15 s). It corrects the browser clock to the server's from `meta.generated_at`, so a slow phone clock cannot make old data look fresh. **Replay** (`replaySource.ts`) plays a recording at 1× or 4× on a virtual clock, keeps the `REPLAY · recorded <date>` label and lists the recorder's own pauses, which are not feed gaps. Both produce the same `TripSnapshot` (`snapshot.ts`), so a replay runs exactly the live code; the replay even works out the stop just passed the way the backend does.
- [x] **Position estimator** (`estimator.ts`), §4.4 as now specified: rule 0 (reports more than 150 m bus / 250 m ferry from the shape ignored), projection from the previous report with the 300 m reset, the report anchored at its own timestamp, the blended first-leg speed, the 2 s blend that never moves backwards on screen (a report behind the shown position holds it; slower new predictions do not pull it back; only a reset jumps), dead reckoning stop by stop, Live / Estimated / Stale (90 s, 10 min; a report the server calls stale is never Live), and `s_ghost`. Shapes are decoded from the published `shapes.json` (encoded polyline, precision 5, latitude first), with the §3.3 version check (`shapes.ts`: snap only when the versions match; `outdated`, `missing_shape`, `no_shape_id`, `no_pack` otherwise).
- [x] **Trip progress** (`tripProgress.ts`): next stop and stops remaining (a report past a stop TransLink still lists counts it as passed), the arrival time and its range, the delay and positions for the on-time track bar, and the alerts "2 stops to go" and "Your stop is next", each once per destination; when two stops pass between updates only the more urgent one fires.
- [x] **Window-side guide** (`landmarks.ts`): the point rule (relative bearing from `tangent(s + 40 m)`, within 400 m, 30°-150° right / 210°-330° left, the side locked for 8 s) and the span rule (`s_cross` once per trip; ahead / overhead ±60 m / gone; a route that never crosses the span treats its nearest point as a point landmark). The manifest type and the two M6 landmarks are seeded in `landmarks/manifest.json`, from OpenStreetMap as S2 read them on 2026-11-29: the Wheel of Brisbane (node 2512789117, −27.4753229, 153.0208953) and Story Bridge's span (the two ends of way 507264554). Model paths stay `null` until M6.3/M6.4.
- [x] **Recordings**: the two §4.8 Replay candidates are in `replays/` (`citycat-1.json` = trip 39405762, `citycat-2.json` = 39405788, 205 KiB together), ready for M6.5's Pages build to copy; the other eleven S2 recordings are test fixtures, gzipped to 140 KiB in all (`frontend/src/ride/test/fixtures/`).

**Decisions taken in M6.2 (each has a clear recommendation; change them if the owner prefers):**
- **A stop TransLink drops has been left.** The API lists only the stops ahead, so the estimator keeps every stop seen during the ride. A dropped stop takes its timetabled time plus the current delay, and is never held past the update that dropped it. Keeping its last prediction instead held vehicles at stops they had left (bus median 61.2 m instead of 56.5 m). The same rule gives the on-time position the passed stop's true timetabled time.
- **The ETA range** is ±30 s around TransLink's prediction while Live (about the median report lag). It widens by 30 s for each minute since the last report once the state is not Live, counted from the report, so it is 45 s wider when Estimated begins at 90 s and about 60 s wider after 2 minutes, as the demo script expects (§6). The arrival time itself is always TransLink's prediction, never estimated.
- **Without the stop just passed** (`passed_stop` is null after a backend cold start, an M6.1 known limit), the on-time position is `null` whenever it would fall before the first stop the estimator knows, so the track bar hides the hollow dot for a vehicle running early (`ghostMissing: "before_known_stops"`), while the delay text still shows. Once a stop drops during the ride, it is known and the dot comes back. A position before the first known stop is likewise `null` for a trip followed on predictions alone. No time is invented.
- Null API fields: a stop without `stop_sequence` or coordinates cannot position the vehicle and is left out of the estimate (it still counts in stops remaining); a stop with neither a predicted nor a timetabled time is left out of the timeline; predictions with no timestamp never count as recent; a trip whose mode is not `ferry` (or is null) uses the bus limits.

**Measured (Vitest, the §1.6 measure through the replay source: the estimate at each report's own timestamp, from earlier polls only, great-circle distance against the report):**

| | n | median | 90th percentile | Target |
| --- | --- | --- | --- | --- |
| **CityCats (6 trips)** | 587 | **28.5 m** | **90.4 m** | ≤ 40 m / ≤ 120 m: **met** (the M6 gate) |
| Buses (7 trips) | 775 | 56.5 m | 168.0 m | ≤ 60 m / ≤ 180 m, recorded, not a gate |

Per CityCat trip (median / p90, m): 39405762 31.0 / 77.2; 39405788 21.1 / 90.6; 39405804 26.5 / 120.6; 39405765 31.7 / 83.6; 39405778 33.3 / 97.3; 39405864 (upstream) 28.7 / 77.5. The CityCat numbers equal S2's trip for trip, although M6.2 sees only what the live API gives (the stops ahead and, after the first drop, the stop just passed), where S2 read the whole timetable. The gate is on the pooled figures; one trip (39405804) has a p90 of 120.6 m on its own, as in S2. Bus medians also equal S2's; the bus 90th percentile is 168.0 m against S2's 169.4 m (routes 204 and 306 improve) because a dropped stop is never held past the update that dropped it. The test fails if the pooled CityCat numbers miss the targets.
- On `citycat-1` replayed through the whole pipeline, the Wheel card says right and the Story Bridge card goes ahead → overhead → gone; on the upstream recording the Wheel is on the left. On `citycat-2`, the real 265 s gap turns LIVE into ESTIMATED with the vehicle still moving.
- Tests: frontend **133** (38 before, 95 new: one or more per §4.4 rule, every §4.7 test the plan lists, alert thresholds, both data sources, and null handling for every nullable field of the trip endpoint); backend 463, unchanged. ESLint, the TypeScript check and the production build pass.

**Known limits:**
- Not visible yet: no map, scene or overlay (M6.3, M6.4). The guide's `update` and the estimator's `at` are written to be called every frame.
- The live source is tested against scripted answers, not yet against the deployed backend; the first real check is M6.3's Ride button.
- A replay starts like a cold-started backend: the stop just passed is unknown until the first stop drops (the first minute or two), so the hollow dot can be hidden at the very start. M6.5 could seed it from the recording's timetable if the demo needs it.
- The rider-view error (§1.6, recorded, not a gate; S2: 31.6 / 168.8 m) and the arrival-time error were not recomputed.
- `landmarks/manifest.json` is not published yet: M6.4 adds the copy step to `pages.yml` with the models.
- Ride tests run in Node (`// @vitest-environment node`), reading the recordings from disk with two Node functions declared in `src/ride/test/node-shims.d.ts` rather than adding `@types/node` to the browser code's types.

## Ride mode M6.3 — 3D scene (merged 2026-11-30)
The third of M6's five pull requests (design plan §6): the Ride view's scene, camera and entries. The overlay (data-state label, ETA range, track bar, guide card, banners) and Story Bridge are M6.4; the Replay page is M6.5.
- [x] **Ride view** at `#/ride/<trip_id>` (`frontend/src/views/RideView.tsx`), entered from a **Ride** button in the map's vehicle details and on each running trip in the Routes view (§1.3). It runs M6.2's live data source and estimator; for a live trip the shape comes from `shapes.json` on GitHub Pages with the §3.3 version check (without a match, the vehicle stands at its reported positions and the view says "Route shapes outdated"). The view shows the route, the headsign and the source's state (finding the vehicle, waking up, unavailable) until M6.4's overlay replaces it. **Development only:** `?replay=citycat-1` (optionally `&speed=4&from=<minutes>`) plays a recording from `replays/`, and the dev server serves `landmarks/` and `replays/` from the repository, so the scene can be checked without a live ferry or a publish. `?hud=1` shows frame time, draw calls, triangles and warm-up times in any build (§5.5); `?tier=2d|high` fixes the tier in development.
- [x] **Scene** (`src/ride/scene/rideScene.ts`): OpenFreeMap's Positron style in fixed daytime whatever the app theme, `fill-extrusion` buildings from `render_height` in the day palette (#d4d7d9 at ground to #f6f7f7 at 150 m, brighter with height), a map light and a three.js light both fixed from the north-north-east (azimuth 34°, 50° up), the route as a line, and a three.js custom layer sharing MapLibre's depth buffer. The three.js frame is local metres around (153.0275, −27.4725) with spike S3's one matrix to mercator, built in 64-bit numbers each frame (`localFrame.ts`, checked against MapLibre's own `MercatorCoordinate`). Positron's three US road-shield layers are dropped (their filters printed a console warning per unnumbered road).
- [x] **Vehicle**: a low-poly CityCat built in code (twin hulls, deck, two-tone cabin, wheelhouse; about 25 × 7.4 m; one geometry with vertex colours, 164 triangles, one draw call) and a 12.5 m bus block for bus rides (`vehicleModels.ts`). It faces along the route between `s − 20 m` and `s + 20 m`.
- [x] **Camera rig** (`cameraRig.ts`): critically damped springs (exact per-frame solution, so the same motion at any frame rate) on the centre (`point(s)`, ω 4), the bearing of `tangent(s + 40 m)` (ω 1.6, the short way through north) and the zoom (ω 0.5), pitch 60°, zoom 17.5 stopped to 16.8 cruising (inside 15.5-17.5), the vehicle placed about 65 % down the screen. A frame longer than 0.25 s (a hidden tab) counts as 0.25 s.
- [x] **Smoothing what is shown of `s`**: the estimator blends each vehicle report over 2 s, but a snapshot whose new predictions move its timeline forward moves the displayed `s` in one frame (on `citycat-1`: +395 m at 7.3 min, +161 m at 16.0 min near South Bank; on `citycat-2`: +670 m at 47.5 min when the real 265 s gap ends). The scene shows the vehicle through a critically damped spring on `s` (`DistanceSmoother`, ω 3): it never moves backwards while the estimate moves forwards, trails a steady 10 m/s by under 7 m, and turns those steps into glides of about a second. The overlay in M6.4 reads the estimator directly.
- [x] **Landmarks from the manifest** (`landmarkModels.ts`): each manifest landmark now lists its `models` (file, anchor, ground elevation, rotation as the compass bearing of the model's north, glTF −Z, scale, footprints to hide, and an optional `placeholderBox`). The **Wheel of Brisbane** (`landmarks/wheel-of-brisbane.glb`, the owner's 76 KB model) stands at OSM node 2512789117 with rotation 233.1°, so its face (+Z) looks towards the river at 53.1° as in S3. At load its 5 meshes are baked and **merged into one draw call** (1,028 triangles; materials switched to Lambert shading), and **each model is drawn once off screen** into a 64 × 64 target with the scene's own lights, so its shader and GPU upload happen at load rather than when it first comes into view (S3's 196-203 ms frame). The **boarding pavilion** (`landmarks/wheel-pavilion.glb`, the owner's second Blender model, added 2026-12-19: a base and an overhanging roof, 24 triangles, one material, 3.6 KB) stands at 153.0208902, −27.4752704 with rotation 0 (model +X east, north = glTF −Z); its 2 meshes merge into one draw call. It covers the canopy footprints under the Wheel (see below). `hideFootprints` lists are empty (§3.4, S5) but supported, and so is `placeholderBox`, a box drawn in code for a model not yet made (the pavilion used one until its file arrived).
- [x] **Quality tiers** (`qualityTier.ts`): High, and 2D (pitch 0, no three.js, the vehicle as an arrow marker on the route) when the average frame over 5 s is slower than 30 fps after a 10 s grace (once, never back up), when the three.js layer cannot start, or when OpenFreeMap's style or tiles fail (a plain background with the route; no style within 15 s, or 6 tile failures before any tile). Without WebGL at all the view says so.
- [x] **GitHub Pages**: `pages.yml` copies `landmarks/` (manifest and `.glb` files, checking that every non-placeholder model file exists) into `dist-pages/landmarks/` and checks that `landmarks/manifest.json` and `landmarks/wheel-of-brisbane.glb` answer 200 after the deploy; the landing page links the manifest. Production loads the models from `https://stevensu04.github.io/brispulse/landmarks/` (already allowed by the Content Security Policy).
- [x] **three.js loads only in the Ride view** (lazy route chunk; `three` 0.186.1, the version Phase 0 measured).

**Pavilion footprint check (for the owner's Blender model).** Measured in the browser from OpenFreeMap's building features, in metres from the pavilion anchor: the 5 m canopies (feature 16784030) reach 16.1 m west, 15.7 m east, 17.0 m north and 13.2 m south (31.8 × 30.2 m, centred 0.2 m west and 1.9 m north of the anchor); the ticket office (5895336052) is flat. A 32 × 34 m box centred on the anchor would leave a 0.1 m sliver on the west side and a wall exactly on the canopy's north wall (coplanar faces flicker), so the model had to reach at least 16.4 m west and 17.3 m north of its origin and stand at least 5.5 m tall. **The owner's model meets this:** the base spans ±16.5 m east-west and ±17.5 m north-south up to 4.7 m, and the roof ±17.5 × ±18.5 m from 5.3 to 5.9 m (a unit test checks these margins). No face lies in a canopy's plane (canopy tops 5.0 m, base top 4.7 m, roof underside 5.3 m), so nothing z-fights; up close the 0.6 m gap between base and roof shows as a thin light line, under a pixel at the follow zoom. Checked from the west, north and south-west in the browser: no canopy shows through.

**Measured:**

| | Before (main) | M6.3 | Budget (§5.1) |
| --- | --- | --- | --- |
| App chunk, gzipped | 91.7 kB | 91.9 kB | |
| Map library chunk (shared by Map and Ride), gzipped | 292.4 kB (with the Map view) | 293.6 kB + Map view 2.8 kB | |
| Ride chunk (three.js, GLTFLoader, scene, M6.2 logic), gzipped | — | **169.5 kB** | three.js "roughly 150 kB" [A] |
| JavaScript for a Ride visit, gzipped | — | **555 kB** | ≤ 600 kB: **met** |
| MapLibre's worker (a separate file, both views), gzipped | 147.2 kB | 147.2 kB | not counted in the §5.1 figures |
| Draw calls added by three.js at South Bank | — | 3 (Wheel, pavilion, CityCat) | ≤ 40 |
| Triangles drawn by three.js at South Bank | — | 1,216 (Wheel 1,028, pavilion 24, CityCat 164) | ≤ 150,000 |
| Landmark data on the first visit | — | 76 KB Wheel + 3.6 KB pavilion + 1.4 KB manifest | ≤ 600 kB for two landmarks |
| Warm-up draw at load (browser pane, background page) | — | Wheel 68.9 ms, pavilion 0.3 ms, CityCat about 43 ms | off the ride's frames |

- Checked in the built-in browser at phone size (375 × 812) on `citycat-1`: the CityCat follows the river, the camera follows without a jump, the Wheel and the pavilion stand at South Bank by Clem Jones Promenade with no canopy showing through, and the console is clean. A live bus ride opened from the Routes view's Ride button through the local backend, with the shape from GitHub Pages. The production build served by the backend shows no Content Security Policy error (the landmarks answer 404 there until this is merged and Pages deploys). Screenshots: `docs/screenshots/m6-3/`.
- The browser pane ran as a background page, so its frame rate (about 15 fps) says nothing about the phones; the motion was checked from the camera's per-frame movement instead, and by simulating the whole of both replays at 60 fps (the camera's 99th-percentile speed 30-36 m/s at 1×, the glides above being the maximum).
- Tests: frontend **172** (133 before, 39 new: the local-metre transform and matrix against MapLibre, model rotation, the camera rig and the distance smoother, the mesh merge on synthetic models and on the Wheel's and the pavilion's `.glb` files (the pavilion against the measured canopy footprint), the vehicle triangle budget and face winding, the tier monitor, the manifest's model entries); backend 463, unchanged. ESLint, the TypeScript check and the production build pass.

**Known limits:**
- **Not yet measured on the phones:** the iPhone 13 Pro ≥ 30 fps for 10 minutes (the M6.3 gate) is the owner's check on the live site after the merge; the procedure is in the pull request.
- The estimator's prediction-driven steps (above) are smoothed in the scene, not fixed in the estimator; blending them there too would help M6.4's track bar.
- The vehicle is drawn at true size, about 20-35 CSS pixels long at the follow zoom; M6.4 can add a highlight if the demo needs one.
- The Ride view's text panel is a stand-in for M6.4's overlay; it already shows **REPLAY · recorded <date>** whenever the development replay runs.
- Map tiles in a ride are cached only by the browser, as before (§5.2).

## Ride mode M6.4 — Overlay and second landmark (merged 2026-12-20)
The fourth of M6's five pull requests (design plan §6): everything the rider reads on top of the scene, and Story Bridge. The Replay page, Wake Lock and the measurements are M6.5.
- [x] **Data-state label** (`src/views/RideOverlay.tsx`): a large **LIVE** (green), **ESTIMATED** (amber) or **STALE** (grey) word with an icon, under the title, with a caption: "Report 30 s ago", "No report for 2 min: position estimated", or "No update for 10 min or more. Check outside." The vehicle is drawn solid while Live, at 42 % opacity while Estimated (still moving) and 28 % when Stale (stopped), in 3D (`setVehicleState` in `rideScene.ts`, translucent hulls do not write depth) and on the 2D marker.
- [x] **Bottom sheet**: next stop and stops left (or "stops to yours"); the arrival time with a **range bar** on a ±4 min scale whose band is the ETA range from M6.2's `arrivalOf` (±30 s while Live, widened by 30 s per minute since the last report), teal while Live and amber while Estimated, with the range in words ("±30 s", "±1½ min"); the **on-time track bar** (§1.5): a 3 km window of the route with the vehicle (solid dot) fixed at 35 %, the stops as ticks, the on-time position (hollow dot, or an arrow at the end when it is off the window) and "+3 min late" / "2 min early" / "On time"; and **Your stop**, a list of the stops ahead.
- [x] **Destination banners**: "2 stops to go" and "Your stop is next" from M6.2's tracker, each once per destination, as a large banner at the top for 10 s (closable; `role="alert"`). Choosing a stop says "Alerts show only while this page is open" (§4.6).
- [x] **Window-side cards** (§4.7) from M6.2's guide, checked every frame against the position the scene shows (the smoothed `s`, so a card never runs ahead of the picture): "Wheel of Brisbane · on your right" in a card on the right of the screen (left cards on the left), "Story Bridge · ahead" and "· overhead" in the middle, with the manifest's one-line description.
- [x] **Story Bridge model** (`landmarks/story-bridge.glb`): first a stand-in built in code by a Node script (2,484 triangles, 155 KB), **replaced on 2026-12-22 by a model made in Blender** (its own section below), with the same file name, origin (mid-span, water level) and axes.
- [x] **Architecture**: the overlay's logic is a pure `OverlayModel` (`src/ride/overlay.ts`), which the session runs four times a second; React re-renders only when the rounded overlay changes. When a trip drops out of TransLink's feed (citycat-2's real 265 s gap), the stops and predictions last seen stay on screen while the label turns ESTIMATED and the range widens, instead of the sheet going blank.
- [x] **Camera**: the vehicle sits about 70 % of the way down the part of the map the sheet leaves free (measured with a `ResizeObserver`), so the sheet never covers it.
- [x] **Fix (existing bug)**: at phone width the map's height rule for the bottom navigation bar was overridden by the later base rule, so the Map view and the Ride view ran 61 px under the bottom bar. Fixed by moving the phone-width rule after the base rule.
- [x] `pages.yml` also checks that `landmarks/story-bridge.glb` answers 200 after the deploy.

**Checked in the built-in browser at phone size (375 × 812)**, on the development replay (screenshots in `docs/screenshots/m6-4/`):
- citycat-1 at 16 min: "Wheel of Brisbane · on your right" on the right; at 33-35 min: "Story Bridge · ahead", then "overhead" as the CityCat passes under the model, then no card.
- citycat-2 at 44-46 min (the real gap): LIVE with "+3 min late" (solid dot behind the hollow dot), then ESTIMATED with the vehicle translucent and still moving, the ETA range from ±30 s to ±55 s and ±1½ min.
- Choosing Bretts Wharf two stops ahead showed "2 stops to go".
- axe-core 4.14.1 on the Ride view: 0 violations, 38 passes. Colour contrast is "incomplete" in axe (the overlay sits on the WebGL canvas), so the pairs were computed: white on LIVE green 5.5:1, on ESTIMATED amber 4.9:1 (darkened from 4.2:1 for the small caption), on STALE grey 6.5:1, on teal 5.5:1; late red 5.6:1 and early blue 5.9:1 on white.

**Measured:**

| | M6.3 | M6.4 | Budget (§5.1) |
| --- | --- | --- | --- |
| Ride chunk, gzipped | 169.5 kB | **174.3 kB** | |
| JavaScript for a Ride visit, gzipped | 555 kB | **560 kB** | ≤ 600 kB: **met** |
| Landmark data on the first visit | 81 KB | **236 KB** (+155 KB Story Bridge) | ≤ 600 kB for two landmarks: **met** |
| Triangles drawn by three.js near Story Bridge | — | 2,648 (bridge 2,484, CityCat 164); 4,484 since 2026-12-22 | ≤ 150,000 |
| Draw calls added by three.js near Story Bridge | — | 2 | ≤ 40 |

- Tests: frontend **189** (172 before, 17 new: the track bar window, the ETA range bar and its wording, the delay wording, the overlay on both recordings (citycat-2's gap keeps a next stop and an ETA while the range widens about 60 s by 2 minutes; citycat-1 with a destination fires "2 stops to go" then "Your stop is next" once each, and a banner lasts 10 s), the Story Bridge model (one draw call, budget, proportions, clear channel) and its manifest placement); backend 463, unchanged. ESLint, the TypeScript check and the production build pass.

**Known limits:**
- ~~Story Bridge is a code-built stand-in~~ **replaced 2026-12-22** ("Story Bridge modelled in Blender", below). The stand-in's anchor arms were too long (123 m; the real ones are 82.1 m) and it stood 3.5° askew.
- **Not yet checked on the phones**: "the states read clearly in a screen recording on a phone" (the M6.4 gate) is the owner's check with QuickTime on the iPhone, on the Replay page once M6.5 publishes it.
- At the start of a replay (or after a backend cold start) the hollow dot can be missing for a vehicle running early, until the first stop drops (M6.2 known limit); the demo's late case shows it.
- On a narrow phone the Wheel is often beside the vehicle and off the edge of the screen when its card is up; the card is right, the picture just does not show the Wheel then. **Fixed 2026-12-21** ("Framing the Wheel", below).
- The overlay is in English only and uses fixed daytime colours whatever the app theme, like the scene.

## Ride mode M6.5 — Replay page and the last code (merged 2026-12-20)
The fifth of M6's five pull requests (design plan §6), stacked on M6.4's. It finishes M6's code; what is left of M6's "Done when" needs the owner, the phones and a real ferry (see **Open owner actions**).
- [x] **Replay page** (§4.8): `frontend/replay.html` → `src/replay-main.tsx` → `src/replay/ReplayPage.tsx`, a second Vite entry that mounts only the Ride view with the replay data source. It does not import `App.tsx` and calls no `/api/v1` endpoint. Built by `npm run build:replay` (`vite.replay.config.ts`, base `/brispulse/`, landmarks read from the same site) and published at `https://stevensu04.github.io/brispulse/replay.html?trip=citycat-1`. A slim header switches between **Ride 1** (citycat-1, from 16 min: crossing from North Quay to South Bank as the Wheel card comes up, Story Bridge about 18 min later at 1×) and **Ride 2** (citycat-2, from 42.5 min: "+3 min late", then the real 265 s gap at 43.6 min) and links to the live app. Options: `&speed=4`, `&from=<minutes>`, `&hud=1`.
- [x] **1× / 4×** switch in the Ride view's title panel for any replay, changing speed without a jump in time; the chip reads **REPLAY · recorded 2026-11-29** at all times, plus **· 4×** when sped up.
- [x] **Wake Lock** (`src/ride/wakeLock.ts`, §4.6): requested when a ride starts (live or replay), requested again on every return to the page, released when the ride ends. If the browser refuses, the view says "The screen may lock during the ride". **On every return** the ride re-synchronises (Safari runs nothing while hidden, S4): the shown position and the camera jump to where the vehicle is now instead of gliding there, and a live ride asks for the trip at once.
- [x] **Layout, from checking the Replay page at phone size**: the window-side cards now sit in the same flow as the title and the state label (always just under them, whatever their height), and the camera centres the vehicle between the bottom of the title and label plus room for one card (84 px, measured with a `ResizeObserver`) and the top of the sheet, so a card never covers the vehicle. Under Story Bridge the truss itself hides the CityCat for a few seconds, as it should.
- [x] **TransLink attribution** on the Ride map (MapLibre's attribution control), since the Replay page has no About page.
- [x] `pages.yml`: Node 22, `npm ci`, `npm run build:replay` into `dist-pages/`, `replays/*.json` copied, and after the deploy it checks that `replay.html` and both recordings answer 200 (with `shapes.json` and the landmarks). The landing page links the Replay page.
- [x] **README** opens with Ride mode: the Replay link and three measured numbers (CityCat position error 28.5 / 90.4 m; iPhone 13 Pro 60 fps over 30 minutes warm, from spike S3's test page; report age median 26 s, up to 56 s, against the 90 s limit). A marked slot waits for the demo video.

**Checked** in the built-in browser at phone size, on the production build served from a local copy of the Pages site (`/brispulse/` with `replays/` and `landmarks/` beside it): the page loads only from its own origin and OpenFreeMap (the recording, the manifest and the three models all 200; no request to `onrender.com` or `/api/v1`), Ride 1 plays from the crossing to South Bank with the Wheel card, Ride 2 shows "+3 min late" and the 4× switch works. The browser pane's Wake Lock is refused (it is not a phone), which the view reports. Screenshots: `docs/screenshots/m6-5/`.

**Measured:**

| | Value | Budget (§5.1) |
| --- | --- | --- |
| Replay page JavaScript, gzipped (one chunk: React, MapLibre, three.js, the Ride view) | **538 kB** | ≤ 600 kB: **met** |
| Replay page CSS, gzipped | 14.9 kB | |
| First visit, data (JavaScript 538 kB, MapLibre worker 147 kB and CSS 15 kB gzipped, the three landmark models 236 KB, one recording about 100 KB) | about 1.0 MB plus map tiles | ≤ 3 MB: **met** |

- Tests: frontend **198** (189 before, 9 new: the wake lock held, re-requested on 3 returns, never requested twice or while hidden, refused or missing, released after the ride; the Replay page's address); backend 463, unchanged. ESLint, the TypeScript check, the app build and the Replay build pass.

**Known limits:**
- A replay keeps playing in real time while the page is hidden, as a live trip would; it is not paused.
- On the Replay page the follow camera sometimes passes behind CBD towers when the CityCat docks at a city-side terminal (North Quay); Ride 1 starts just after that. The camera does not avoid buildings (M6.3 design).
- The "Done when" items that need the phones, a real ferry or GitHub Pages after the merge are not checked here (see **Open owner actions**).

**After the merge (2026-12-20):** the live Replay page, opened cold in the desktop browser pane, loaded only from `stevensu04.github.io` (8 requests) and OpenFreeMap (6), none to `onrender.com` or `/api`; the script arrived at 0.87 s, the recording at 1.23 s, the first tiles at 1.29 s, the three models by 1.96 s and the last tiles by 2.40 s, and the ferry was moving. Not yet measured on the iPhone over mobile data.

### Phone layout follow-up (merged 2026-12-20, PR #17 and #18)
The owner's first look on the iPhone 13 Pro (Safari, 2026-12-20): the title card, the LIVE label, the Wheel card and the full trip sheet left the vehicle a strip about 50 px high between the label and the card, so it was hidden. And keep-awake was refused.
- [x] **Phones (≤ 760 px wide):** the title (ellipsised) and the state label share one row; the replay chip shows only "REPLAY" (the date stays on wider screens); the back button is an arrow; a landmark card is one line (the description shows on wider screens); the sheet starts **folded**: next stop and stops left, arrival with its range bar, and the early / late text beside "Arrives". A chevron (44 px) opens the on-time track and the stop picker. The state label stays large (1.15 rem, 800 weight, with its icon).
- [x] Room kept for a card under the top row: 84 → 56 px, as a card is now one line on a phone.
- [x] **Keep-awake:** spike S4 asked from a button and was granted; the Replay page asked on load and Safari refused. After a refusal the next tap, click or key press anywhere asks again from inside that gesture (`wakeLock.ts`), and a small **Keep screen on** button replaces the sentence. 2 new tests (200 in all).
- Checked in the built-in browser at 390 × 700 (an iPhone 13 Pro's Safari area): Ride 1 with the Wheel card, folded and opened; Ride 2 at 4× into ESTIMATED (amber label with its two-line caption, translucent ferry, range ±55 s); the main app's Ride view above the bottom navigation; and 1280 × 800, unchanged. In every case the ferry sits in open map. On the iPhone 13 Pro (2026-12-20 run below) the ferry stayed in view while cruising; whether the tap retry is granted there is not checked yet.

## iPhone 13 Pro checks (owner, 2026-12-20)
The owner's run on the iPhone 13 Pro in Safari, on the live Replay page (`replay.html?trip=citycat-1&hud=1`, Ride 1 at 1×), read from screenshots of the `?hud=1` readout.

| Clock | Minutes in | Readout | Battery | Next stop |
| --- | --- | --- | --- | --- |
| 08:43 | 0 | 60 fps, 16.7 ms | 81 % | South Bank (Wheel card "on your right") |
| 08:54 | 11 | 60 fps, 16.7 ms | 79 % | Riverside |
| 09:00 | 17 | 60 fps, 16.7 ms | 77 % | Howard Smith Wharves |
| 09:14 | 31 | 60 fps, 16.7 ms | 74 % | New Farm Park (6 stops left) |

- **Frame rate: PASS.** At least 30 fps after 10 minutes warm, over 31 minutes of a moving ferry (M6 "Done when", and the M6.3 10-minute gate, run here on the Replay page rather than the live site: the same Ride view). The readout is a one-second average at four moments; the view stayed in 3D throughout, and the tier monitor would have switched it to 2D after any 5 s averaging under 30 fps, so no sustained drop happened between them. No Web Inspector timeline was recorded.
- **Battery:** 7 % in 31 minutes (about 14 % an hour), not on a charger. The phone did not get noticeably warm.
- **Keep-awake: not shown by this run.** Auto-Lock was set to Never. Checked on 2026-12-21 instead (below).
- **Story Bridge card:** not watched on the phone. Checked in the built-in browser on the same replay instead (ahead, then overhead; below), and on the phone on 2026-12-21 (below).
- **A first attempt** ran Ride 2, whose recording ends 17.3 minutes after its start point; the ferry then stops and the scene goes still, so its later readings were discarded. Only Ride 1 (43.8 minutes from its start) covers 30 minutes at 1×.
- **The `?hud=1` readout's second line** (draw calls, triangles, tier) was cut off on the phone: PR #18 kept the readout to one line there. Fixed in the same pull request as the camera (below): on a phone the first two lines now run together as one, `60 fps  16.7 ms · 3D 3 draws  1216 tris  high` (312 px wide at 375 px, one line, 21 px tall); the per-model and warm-up lines stay hidden there, and wider screens are unchanged. Memory is not in the readout; it needs Safari Web Inspector.

### Camera at a ferry stop (merged 2026-12-21, PR #19)
**Found on the phone:** docked at Riverside, the camera turned and sat inside the Eagle Street towers: a grey screen, a white wall, no ferry, until the ferry left. Reproduced in the built-in browser on the same replay (`docs/screenshots/camera-at-stops/riverside-before.jpg`).

**Cause:** the camera looked along `tangent(s + 40 m)`. TransLink's ferry shapes are coarse (209 points over 21.6 km on F1) and dip into each pontoon, so 40 m ahead of a docked ferry the shape already points back out into the river. Within 80 m of each intermediate stop that direction swung **136° (median, up to 240°)** on the two replays, which swings a camera that sits behind the vehicle onto the land side.

**Fix:** a ferry camera now looks along the chord from `point(s − 200 m)` to `point(s + 300 m)` (`followBearing` in `cameraRig.ts`). Near stops it swings **15° (median, up to 43-45°)**; between stops it stays within 3° (median, 11° at the 90th percentile) of the old direction. Buses keep `tangent(s + 40 m)`. The window-side guide (§4.7) still uses `tangent(s + 40 m)`, unchanged.
- Checked in the built-in browser at 390 × 700 on citycat-1 from 29.8 minutes: docked at Riverside the camera stays over the river with the towers to one side and the ferry in view, steady for the whole stop; leaving, the Story Bridge card says ahead, then overhead (`riverside-after.jpg`, `story-bridge-overhead.jpg`). Not yet seen on the iPhone.
- Tests: frontend **206** (200 before, 6 new: the swing near every stop of both replays, the match between stops, a bus keeping the tangent, both ends of a shape). ESLint and the TypeScript check pass.
- The same pull request fits the `?hud=1` readout's second line on a phone (above); checked in the built-in browser at 375 × 667, 390 × 700 and 1280 × 800.

### iPhone 13 Pro, after PR #19 (owner, 2026-12-21)
- **Docked at Riverside: fixed.** The camera stays over the river with the towers to one side and the ferry in view.
- **Leaving Riverside:** for a few seconds the towers hide part of the view. The camera looks at the ferry 30° above the horizon, so anything taller than about 0.6 × its distance behind the ferry on the camera's side is in the way: the 100 m+ Eagle Street towers while the ferry is still close to the bank. Left as a known limit (also North Quay, M6.5): avoiding buildings means hiding MapLibre's extrusions between camera and ferry, a larger change; a steeper pitch near stops would weaken the 3D look for the whole ride.
- **`?hud=1` at Riverside: 60 fps, 3D 2 draws, 2,648 triangles, high** (the CityCat 164 + Story Bridge 2,484, already in view about 800 m downstream). The first draw-call reading on the phone.
- **The Wheel card:** the owner saw "Wheel of Brisbane · on your right" for a long time without seeing the Wheel. Measured and fixed below.

### Framing the Wheel while its card is up (merged 2026-12-21, PR #20)
**Measured** in the built-in browser at 390 × 700 on citycat-1 from 16 minutes, logging the `?hud=1` triangles every second (the Wheel adds 1,028 when it is inside the camera's view): the card was up for 39 s; the Wheel was in view for **7 s** with the PR #19 camera, only while docked and then under the overlay, and for 24 s with the earlier `tangent(s + 40 m)` camera, half off the right edge (`docs/screenshots/wheel-framing/before-off-screen.jpg`). **Cause:** an upright phone sees only about ±10.5° across, from a camera about 550 m behind the ferry, so a landmark 100-200 m to the side is 12-20° off the view; PR #19's longer look-ahead turned the camera a little further from South Bank on the approach.

**Changes:**
- **The camera turns to the landmark** (`framingBearing` in `cameraRig.ts`): while a point landmark's card says left or right, the camera turns round the ferry (which stays centred) so the landmark's foot shows half-way from the centre to that side of the screen, matching "on your right". The bearing comes in closed form from the camera's distance, pitch and field of view, read from the map each frame (`RideScene.cameraGeometry`); the turn is limited to 75° from the direction of travel, so a landmark left behind is let go; the rig's bearing spring makes the turn gentle. Only in 3D; Story Bridge (a line landmark the ferry heads straight for) is unchanged.
- **It also pulled back to zoom 16.5** at most while framing (`FRAMING.maxZoom`; removed again by the heads-up change below), so a landmark 300-400 m away shows below the card instead of behind it. Tried 16.8 (the card covered the Wheel, the owner's screenshot `turned-card-covers.png`), 16 (clear, but the CityCat a speck) and 16.5.
- **The title panel folds on a phone** (≤ 760 px), the owner's request: a chevron folds it to one row, the route name, REPLAY (always shown, §4.2) and the chevron; the 1× / 4× switch and "Keep screen on" come back with a tap. Notes (waking up, 2D, shapes outdated) always show. It starts open. Folded, the card moves up about 60 px and the camera's top inset follows (the existing `ResizeObserver`). Wider screens are unchanged.

**Checked** in the built-in browser: at 390 × 700 the Wheel is in view for **the whole 39 s** of the card, below the card with the panel folded (`after-folded.jpg`) and just touching it with the panel open (`after-open.jpg`); at 1280 × 800 the Wheel sits right of centre and the toggle is hidden (`after-desktop.jpg`). Superseded on the phone by PR #21 below.
- Tests: frontend **212** (206 before, 6 new: the landmark lands half-way to its edge for distances 80-400 m and bearings 30°-120° on a phone and a desktop view, as far as it can when too close, the left side mirrored, the 75° limit, the zoom cap and its release). ESLint, the TypeScript check and both builds pass.

### The landmark card as a heads-up; no pull-back (merged 2026-12-21, PR #21)
**The owner's rule:** the card is a heads-up, like a guide on the boat saying "coming up on your right, the Wheel"; once the Wheel is in the picture the card has done its job and only covers it (seen in the desktop app's browser pane after PR #20).

**Changes:**
- **`HeadsUp`** (`landmarks.ts`): each card shows for at least 3 s of real time (`HEADS_UP.minShownS`, whatever the replay speed), then goes as soon as its landmark is on screen, and stays gone until the guide drops the card. The camera keeps framing the landmark after the card has gone: framing reads the guide's cards, the overlay reads the shown ones.
- **"On screen"** (`RideScene.showsOnScreen`): the landmark's ground point projects inside the map, at least 40 px below the top controls (so a tall landmark there is not cut off) and above the sheet. 3D only: in 2D the card is the only cue, so it stays. Story Bridge (a line landmark) keeps its card as before.
- **The zoom pull-back is removed** (`FRAMING.maxZoom`, `RigTarget.maxZoom`): it only kept the Wheel clear of the card, and without it the Wheel and the CityCat are about 1.5 times larger.

**Checked** in the built-in browser on citycat-1 from 16 minutes, logging the card every 250 ms. At 390 × 700, panel open: the card came up while the camera still faced ahead (Wheel off screen, `1 draws`), the camera turned, and the card went 3.5 s after it appeared with the Wheel fully in view (`docs/screenshots/wheel-heads-up/1-card-before-turn.jpg`, `2-wheel-in-view-card-gone.jpg`). Panel folded: the same, the Wheel's rim touching the LIVE label for a moment while the camera turns (`3-folded-no-pull-back.jpg`). At 1280 × 800 the card goes and the Wheel stands right of centre; only the `?hud=1` debug readout sits over it there (`4-desktop-wheel.png`). **Seen on the iPhone on 2026-12-21: PASS** (below).
- Tests: frontend **214** (212 before; 4 new for `HeadsUp`: the minimum time, staying up while off screen, staying gone, each landmark apart and a card shown anew; 2 removed with the pull-back). ESLint, the TypeScript check and both builds pass.

### iPhone 13 Pro, after PR #21 (owner, 2026-12-21)
The owner's run in Safari on the live Replay page with `&hud=1`, Auto-Lock at 1 minute, read from screenshots.

| Check | Result |
| --- | --- |
| Wheel card as a heads-up (Ride 1 from 16 min) | **PASS.** The card came up while the Wheel was half off the right edge; once the Wheel was fully in the picture the card was gone and the Wheel stayed framed (06:50, 06:56). Past South Bank the camera turned back along the route (07:00, `1 draws 164 tris`) |
| Story Bridge cards (`&from=32.5`) | **PASS.** "ahead" after leaving Riverside (07:04), "overhead" as the CityCat passed under (07:05), then gone; the truss hid the CityCat for a few seconds just after, as expected (M6.5) |
| Keep-awake (PR #17) | **PASS.** One tap on the page and the **Keep screen on** button was gone; the screen did not dim from 06:56 to 07:00, four times the 1-minute Auto-Lock, the phone left alone |
| Docked at Riverside (PR #19) | The camera stayed over the river with the ferry in view (07:03) |
| Frame rate | 59-60 fps throughout, tier `high` |

**Draw calls on the phone** (`?hud=1`, three.js layer only):

| Where | Draws | Triangles | What is drawn |
| --- | --- | --- | --- |
| Mid-river, no landmark in view | 1 | 164 | the CityCat |
| South Bank | 3 | 1,216 | the CityCat, the Wheel 1,028, the pavilion 24 |
| Riverside to under Story Bridge | 2 | 2,648 (4,484 since the Blender model of 2026-12-22) | the CityCat 164, Story Bridge 2,484 (now 4,320) |

All far inside the §5.1 budget (≤ 40 draws, ≤ 150,000 triangles). The same numbers as in the built-in browser.

**Tip for testing a later part of a ride:** the Replay page takes `&from=<minutes into the recording>`; on citycat-1 the CityCat is docked at Riverside from 30.0 to 33.3 minutes and passes under Story Bridge at about 34.5. Tapping the **Ride 1** tab goes back to its default start (16 minutes).

## Story Bridge modelled in Blender (2026-12-22)
**Who made it:** Claude, with a Blender script (`landmarks/tools/story_bridge.py`), at the owner's request. The owner modelled the Wheel of Brisbane and its pavilion by hand in Blender; the bridge is not the owner's hand work. It replaces the Node stand-in, whose script is gone.

`/Applications/Blender.app/Contents/MacOS/Blender --background --python landmarks/tools/story_bridge.py` (Blender 5.2.2) rewrites `landmarks/story-bridge.glb`, byte for byte the same on every run; `-- --blend FILE` also saves the editable scene, in 14 parts named after the bridge's own.

| | Stand-in | Blender model |
| --- | --- | --- |
| Triangles / file | 2,484 / 155 KB | **4,320 / 277 KB** (limits 15,000 / 300 KB) |
| Draw calls | 1 | 1 (14 parts, one material, merged at load) |
| Landmark data on the first visit | 236 KB | **359 KB** (budget 600 KB) |
| Truss | 529 m: anchor arms 123 m, ends 10 m deep | 446 m: anchor arms 82.1 m, ends down to the deck |
| Bearing | 2.15° | **358.66°** |

**Where the figures come from**
- **Published:** anchor spans 82.1 m; main span 281.7 m = two 93.9 m cantilevers + a 93.9 m suspended span; an 18.3 m deck between the trusses with 3 m footways outside them; 93 m of steel Warren trusses, 118 m of concrete spans and 72 m of walls on the southern approach ([Queensland Heritage Register 600240](https://apps.des.qld.gov.au/heritage-register/detail/?id=600240), read through search extracts because the register's site does not serve the entry to a script). 30.4 m of clearance, 74 m high, no anchor pier in the north, where the bridge is held in the cliff ([Wikipedia](https://en.wikipedia.org/wiki/Story_Bridge)).
- **Derived:** the spans are whole numbers of 38 ft 6 in panels, 7 + 24 + 7; the photos show the same count.
- **Measured from a photo:** the top chord's height at every panel point, and the pattern of verticals and diagonals (K panels beside the main piers, single diagonals at mid-span), by fitting the perspective of [this Commons photo](https://commons.wikimedia.org/wiki/File:Story_Bridge,_Brisbane,_March_2020.jpg) to the known panel points: 31 points, 4 px rms in a 4,032 px image. The truss is 8.4 m deep above the road at mid-span and runs down to the deck at the ends.
- **Estimated by eye** from other Commons photos ([panorama](https://commons.wikimedia.org/wiki/File:Story_Bridge_Panorama.jpg), [from the river](https://commons.wikimedia.org/wiki/File:BNE-StoryBridge-fromCityCat.jpg), [from below](https://commons.wikimedia.org/wiki/File:Under_the_Story_Bridge,_Brisbane,_Queensland.jpg), [the southern portal](https://commons.wikimedia.org/wiki/File:Story_Bridge,_Brisbane,_2021,_01.jpg)): the piers and their arch, three approach spans, the bracing between the trusses, the north abutment. Members are about twice as thick as the real ones, to read at 1 m per pixel. No photo is in the repository.

**Position: the anchor was right, the bearing was wrong.**
- S5 suspected that OSM way 507264554 ran only from the north end to the south river pier, which would put mid-span about 80 m further south. It does not: the way is the outline of the whole main bridge. It is 443 m long; anchor + main + anchor span is 445.9 m. Its middle is within 0.1 m of the manifest's anchor, OSM's two navigation lights for the channel hang within 3 m of it along the bridge, and the river banks cross the centre line at 129 m north and 120 m south, so main piers 140.9 m either side stand just inside both banks, as in the photos. **The anchor is unchanged.**
- The manifest's `span` joins two opposite corners of that 27 m wide outline, so its direction is 3.5° off the bridge's. The model was turned to it, which moved each end of the truss about 13 m sideways. It now follows the centre line (1.34° west of north; the mapped roadway gives 1.4°). **The `span` is unchanged:** on citycat-1 the route meets it 3.6 m from where it meets the centre line, small beside the cards' 60 m window.

**Checked in the built-in browser** on citycat-1 at 390 × 844 and 1500 × 900 (`docs/screenshots/story-bridge/`): approaching, under and leaving. The bridge lies along the map's Bradfield Highway, both main piers stand on the banks, the CityCat passes about 45 m north of mid-span, well clear of both piers, and the page logs no errors. Seen from below, only the chords, floor beams, approach trusses and piers show under the deck, along the whole bridge. No flicker was seen, and a check of every pair of faces found none that overlap in one plane with different colours. **Frame rate still to check on the phone:** the browser pane was in the background, where both models stall. Before a stall the same moment ran at 56 fps with the stand-in and 53 fps with this model.

**Known limits**
- The southern approach stops after its 93 m steel part, on a solid pier: the ground is flat here, and the concrete spans climb onto Kangaroo Point. To redo with M7's terrain, together with the stub of cliff at the north end.
- The deck is level; the real one is slightly arched.

**Tests:** 217 frontend tests (214 before). The channel test now looks at whole triangles: the old one looked only at corners, so it could not see a beam that crosses the channel. New: the outline (peaks over the piers, sagging curve, ends down to the deck) and the main piers' positions; the size, outline, pier and bearing tests fail on the stand-in. One more checks that no truss member shows under the deck: in the first version the feet of the verticals, diagonals and end posts ran on to the bottom chords and showed as two rows of loose pieces from the river. They now end inside the slab.

## Logo and navigation redesign (2026-12-22)
The owner supplied the dolphin logo and a picture of the header; the rest was agreed in a numbered table before any code changed.

| | Before | After |
| --- | --- | --- |
| Logo | teal dot | dolphin, 40 px in the header (32 px on the Replay page on a phone) |
| Browser tab, home screen | inline SVG dot; none | `favicon.png` 48 px; `apple-touch-icon.png` 180 px |
| Navigation | a line icon beside every word, mint block | text only, filled block |
| Accent, light / dark | `#0F766E` / `#2FBFA5` | `#04142E` / `#F0EFEC` |
| Header, light / dark | `#FCFCFB` / `#1A1A19` | `#FFFFFF` / `#1B1B1B` |
| Mode, route and alert filters | separate pills with icons | one joined row, `.segments` in `app.css` |

- **Decisions:** the logo's blue (`#0A63F7`) is close to the map's early blue (`#2A78D6`), and its cyan is too pale for text on white, so neither is used in the interface. The font stays the system font. The Ride view keeps its own teal, now a separate token from the accent.
- **Checked in Chrome** with live data at 375 and 1280 px in both themes: no page errors and no sideways scrolling, and none on the Replay page and main screens at 320, 360 and 390 px. axe-core with contrast on: 0 violations on Overview, Map, Routes, a route and Alerts. About has one older finding, not from this change: the "Data feeds right now" section and the table in it share a name. Before and after images: `docs/screenshots/dolphin-redesign/`.
- **Tests:** 225 frontend tests (217 before). New: `tokens.test.ts` computes 4.5:1 contrast for the brand, links and selected blocks in both themes, and that the two dark-theme blocks agree.
- **Known limit:** the artwork is a 2,000 px picture, not a vector. At 16 px the pulse line on the forehead blurs.

## Map colours (2026-12-22)
The owner asked for colours like Apple Maps or Google Maps, saw three light palettes on the real map, and chose the paler Apple one.

| | Before, light / dark | After, light / dark |
| --- | --- | --- |
| Land | `#F2F3F0` / `#0C0C0C` | `#FBFAF4` / `#1C1F22` |
| Water | `#C2C8CA` / `#1B1B1D` | `#B5E3F5` / `#15344A` |
| Parks | `#E6E9E5` / not drawn | `#D8EFC4` / `#2A4A36` |
| Woods | `#DCE0DC` / not drawn | `#CBE8B4` / `#264231` |
| Motorways | white / black | `#BCC3CC` / `#525B66` |

- **How:** `src/lib/basemap.ts` recolours OpenFreeMap's two styles as they load, through MapLibre's `transformStyle`. The live map and the Ride view share it, and the Ride view always uses the light palette. Tiles, attribution and cost (none) are unchanged.
- **Why paler than Apple:** the vehicles are the subject. The late dot has at least 2.9:1 against every light ground, up from 2.3:1 on the grey water; every dot also has a ring.
- **Dark map:** OpenFreeMap's dark style has no layer for parks and reserves, so one is added, and it fills woods with a pattern missing from its own sprite, so they are now a plain colour.
- **Checked in Chrome** at 375 and 1280 px in both themes, zoomed in and out, switching themes both ways, and on the Replay page at South Bank, at Story Bridge and in Ride 2's signal gap (ESTIMATED, translucent ferry). Images: `docs/screenshots/map-colours/`.
- **Tests:** 231 frontend tests (225 before): the recolouring, the added park layer, and dot contrast on every ground in both themes.
- **For a later building palette:** the river is now light blue, so pale blue towers would blend into it.
- **Found here, fixed the same day:** when OpenFreeMap was unreachable, the Ride view said only the route is drawn, but the route line did not appear. The version before this change did the same. See the next section.

## Ride view without OpenFreeMap (2026-12-22)
- **Cause:** the map is created with a `transformStyle`, and MapLibre reuses it for every later `setStyle`. With one set, MapLibre 6.18 waits for the previous style to load before it swaps. When OpenFreeMap's style never loads, neither did the fallback, so the route was never added.
- **Fix:** `rideScene.ts` sets the fallback style without a transform and without a diff.
- **Also fixed:** if the style loaded but the tile index (`/planet`) failed, that was one error, below the limit of six lost tiles, so the ride stayed in 3D with no map. A failed index now changes to 2D at once.
- **Checked in Chrome** at 390 × 844 on citycat-1: everything blocked, a style that never answers, tiles failing, the index failing, and everything but the style failing. All five show the route line and the marker. With nothing blocked the ride is still in 3D.
- **Tests:** four new ones in `rideScene.test.ts` run the real MapLibre with WebGL, the workers and the network faked. Three of them fail on the old code; the fourth covers lost tiles, which already worked.

## Ride view: stops, buildings and dark theme (2026-12-22)
The owner chose from pictures of the real scene (now, warm buildings, warm buildings with a stronger route, dark), then asked for the stops to be marked as TransLink's app does.

| | Before | Light | Dark |
| --- | --- | --- | --- |
| Buildings, low / 60 m / 150 m | `#D4D7D9` / `#E6E8E9` / `#F6F7F7` | `#F0EBE0` / `#F5F1E8` / `#FAF8F2` | `#3D4752` / `#4A5663` / `#5A6877` |
| Shading of the walls (MapLibre light intensity) | 0.35 | 0.18 | 0.3 |
| Route line at zoom 17 | `#0F766E` at 45 %, 6 px | `#0F766E`, 9 px, white edge | `#2FBFA5`, 9 px, dark edge |
| Stops | none | white dot, route-coloured ring | dark dot, route-coloured ring |
| Cards | white in both themes | white | `#1B1B1B`, off-white text |

- **Stops:** passed ones are small, the next one is large and named without its platform. They are drawn where the route passes them, over the buildings (most busway stations have a roof) and under the vehicle. A ride opened midway shows only the stops TransLink still lists, and the last one passed.
- **Distance to the next stop:** along the route from the vehicle as drawn, rounded to 50 m. It is hidden while the state is STALE.
- **Theme change during a ride:** one three.js layer lasts the whole ride, so the vehicle and the landmarks stay. If the other theme's style cannot be fetched, the map stays as it was in 3D. OpenFreeMap's dark style has labels between its roads, so the ride's layers go under the labels on top, not under the first label.
- **Checked in Chrome** at 1280 × 800 and 390 × 844 in both themes: a bus on the M1 busway (a made-up ride on the real route shape, since no bus is recorded), both CityCat recordings, ESTIMATED in the real signal gap, nine quick theme changes, a lost and restored WebGL context, OpenFreeMap blocked, and the Replay page with the system in dark mode. Images: `docs/screenshots/ride-dark-and-stops/`.
- **Tests:** 247 frontend tests (235 before): stop marks, distance, theme changes on the real MapLibre, and contrast of the Ride view's colours in both themes.
- **Not checked:** a live ride, and the frame rate on the iPhone 13 Pro.
- **Known limits:** a vehicle behind or under a building is still hidden, as before.
- **After the merge (2026-12-22):** the owner opened a live route 179 bus on an iPhone, in dark and then in light during the same ride: both showed 60 fps, with the stops in the right places.

## Ride view: larger vehicles and the map credits (2026-12-22)
The live test showed two things to change. The owner chose the size from pictures of three (true size, at least 64 px, at least 90 px).
- **Size:** the vehicle is at least 90 px long before the camera's tilt shortens it (`VEHICLE_MIN_PX`), and never smaller than life. At its true size a moving bus was about 23 px, smaller than a stop's dot. It is now about 3.8 times its true size while moving and 2.7 times at a stop; a CityCat is about 1.6 times while moving.
- **Cost:** a vehicle is longer than the real one, so its front reaches a stop's dot a little early. Its centre and the distance in the sheet are unchanged.
- **Map credits:** on a phone the sheet covered the whole line with TransLink's licence credit. The sheet now sits above the credits, whose height is measured, since they take one to three lines. Measured at nine sizes from 320 to 1280 px wide.
- **Checked in Chrome:** the made-up M1 bus and the CityCat recording at 12 points, on a phone and a computer screen: at platforms, terminals and under the Story Bridge the larger vehicle fits. Image: `docs/screenshots/ride-vehicle-size/`.

- **After the merge (2026-12-22):** the owner opened a live route 130 bus and a live F24 ferry on an iPhone: 60 fps, the size reads well, and the TransLink credit is in view.

## Ride view: bus model and stop names (2026-12-22)
At the larger size the bus looked like a plain grey box with two equal ends, and long stop names were cut off. The owner chose the bus from pictures of three: the plain one, realistic details, or a blue front with an arrow on the roof. They chose the realistic details.
- **Bus:** still one mesh in code and one draw call, 204 triangles (36 before; the budget is 2,000). The follow camera sees the roof and the back, so the detail is there. The front is a band of dark glass on the roof.
- **ESTIMATED and STALE:** a vehicle made of many blocks looked like an X-ray when translucent. It is now drawn once into the depth buffer first, so only its outside shows (one more draw call in these states).
- **Checked in Chrome:** the bus in both themes, from behind and from the side, solid and translucent; the CityCat in the real signal gap of citycat-2. The translucent bus was forced by a script, since no recorded bus ride has a gap. Images: `docs/screenshots/ride-bus-model/`. Not checked: a live ride with the new bus.
- **Stop names:** `stopNameParts` leaves out "ferry terminal" and splits off what follows the last comma. The map shows the name; the sheet shows the name, with the platform or stop number on the line above. Checked against 597 stop names from the live API. The list for choosing a stop and the alert keep the full names.
- **Known limit:** a few long street names, such as "Fig Tree Pocket Rd at Thiesfield Street", are still cut off on a phone.

## Open owner actions
- **Ride mode M6.2:** optionally confirm the two choices listed under M6.2 (the ±30 s ETA range, widened from the last report, and hiding the on-time dot when it cannot be known).
- **Story Bridge (Blender model):** after the merge, look at it once on the iPhone 13 Pro (`replay.html?trip=citycat-1&from=33.6&hud=1`): the frame rate should stay near 60 fps with 2 draws and 4,484 triangles. The editable file is `blender-refs/story-bridge.blend`, outside this repository.
- **Ride mode M6, what is left of "Done when"** (design plan §6), after both merges and a Pages deploy:
  1. With Render asleep (idle 15 minutes or more), open https://stevensu04.github.io/brispulse/replay.html?trip=citycat-1 on the iPhone 13 Pro: it should play within 10 s, with no request to `onrender.com` (Safari Web Inspector, Network).
  2. ~~After two pushes to `main` in a row, `shapes.json`, `landmarks/manifest.json` and `replay.html` still answer 200~~ **done 2026-12-20**: three pushes in a row (`38a3645`, `d3c91f0`, `4cb1d5f`) deployed, and all seven Pages files answer 200; the daily smoke check passed again on 2026-12-19.
  3. ~~iPhone 13 Pro, 30-minute replay at least 30 fps after 10 minutes warm~~ **done 2026-12-20** (60 fps, above). Still to do: a smoke test on the iPhone 18 Pro.
     Also done on the iPhone 13 Pro on 2026-12-21: the Wheel heads-up card, the Story Bridge cards and keep-awake (above).
  4. Ride the Story Bridge downstream CityCat once with the live app's **Ride** button: no errors; the Wheel card says right, Story Bridge goes ahead → overhead → gone; turn on airplane mode for 2 minutes and check the ferry keeps moving, labelled ESTIMATED. Record it with QuickTime (iPhone as camera) so it can be used in the video.
  5. Check in that recording, or a recording of the Replay page, that LIVE / ESTIMATED / STALE read clearly on a phone (the M6.4 gate). LIVE is seen clearly in every phone screenshot so far; ESTIMATED is easiest on Ride 2 as it starts (the feed gap begins at 43.6 minutes and ESTIMATED shows about 1.5 minutes later, so about 2.5 minutes after the 42.5-minute start), STALE on the real ride.
  6. Cut the demo video (§6 script) and put it where the README's comment marks it.
  7. Write the measurements in the roadmap: frame rate, battery and draw calls done (above); memory still to measure with Safari Web Inspector.
- **TransLink's reply** to the approval request sent on 2026-11-17. If they ask for different attribution wording or conditions, the text is in `backend/brispulse/api/views.py` and on the About page.
- **GitHub commit email**: the merge commit `9925d34` (UQ address) is still reachable by its hash; left as is by the owner's decision of 2026-11-17.
