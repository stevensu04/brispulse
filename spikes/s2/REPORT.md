# Spike S2 — Feed recording and estimator replay

**Plan:** [BRISPULSE-RIDE-MODE-DESIGN.md](../../BRISPULSE-RIDE-MODE-DESIGN.md), Phase 0 row S2 (checks §1.5, §1.6, §4.4, §4.7, §4.8).
**Recorded:** Sunday 2026-11-29, 16:36–17:36 Brisbane time (one hour, afternoon), TransLink SEQ GTFS-Realtime.
**Verdict:** **GO for the CityCat gate, with two changes to the §4.4 estimator.** The estimator as written misses the 90th-percentile target for CityCats (131 m against ≤ 120 m). With the two changes below it meets both targets (median 28.5 m, p90 90.4 m). **Buses miss both targets under every variant tried.** Bus targets should be reset to median ≤ 60 m and p90 ≤ 180 m, recorded but not a gate. This needs the owner's agreement (§6: "or the targets are reset with the owner"). **The 3D ghost should not be built** (§1.5). Keep the on-time track bar.

## 1. Method

### Recording
- `record.py` polls VehiclePositions and TripUpdates every 15 s. It reuses the backend's feed settings (`brispulse.config.Settings`: base URL, realtime path, user agent) and its decoder (`brispulse.realtime.decode.decode_feed`). It keeps only the chosen trips and writes one compact JSON line per poll: fetch time, feed header timestamps, the vehicle report (lat, lon, report timestamp, stop sequence, status, vehicle id), and the stop-level predictions (`[sequence, stop_id, arrival, departure, arrival_delay, departure_delay, schedule_relationship]`). It talks to TransLink directly, not to Render.
- Trips were picked from the live feeds and the static GTFS (`SEQ_GTFS.zip` downloaded 2026-11-29, feed files dated 2026-11-29 01:43). The picks were five downstream F1 CityCats spread so that two or more would pass South Bank → Gardens Point → Kangaroo Point → Story Bridge within the hour, one upstream CityCat, and seven buses that were running with 40–70 minutes left.
- `pack.py` joins the polls with each trip's static data: route, headsign, direction, shape polyline (5 decimals), and stops with coordinates and scheduled times. The result is one self-contained file per trip in `recordings/` (format `brispulse-s2-recording/1`, label `REPLAY · recorded 2026-11-29`). A vehicle report or prediction list unchanged since the previous poll is stored as a `v_same`/`u_same` flag. `recording.ts` expands these flags on load.
- **Recorder pauses.** The recording laptop slept from 17:28 to 17:35 despite `caffeinate -i`, so the lid was probably closed. A second short recorder for the last two downstream CityCats lost most of its window the same way. `replay.ts` detects any gap longer than 60 s between polls as a recorder pause. Such a pause is not reported as a feed gap, and no error sample is taken across it. 11 of 1,373 report pairs were skipped for this reason.

### Estimator prototype (`src/estimator.ts`, for M6.2 to build on)
§4.4 is implemented as written:
- The shape is held in local metres, with `s` measured from the points, since the shapes have no `shape_dist_traveled`.
- Stops are projected onto the shape once per trip, in order.
- A report anchors `s` at the **report's own timestamp**, not at its arrival time. It is projected onto the nearest point at or ahead of the current `s`. A jump of more than 300 m backwards resets the state.
- The display blends to the new value over 2 s.
- Dead reckoning works stop by stop toward each stop's predicted arrival and holds through the predicted dwell. It never passes the next stop before that stop's predicted arrival. If the predicted arrival has already passed, the scheduled segment speed is used.
- A report beyond the next stop wins over the prediction.
- Data states: Live up to 90 s after the last report. Estimated while the report or the predictions are less than 10 minutes old. Stale after that, with the vehicle frozen in place.
- `s_ghost` uses the predicted timeline shifted back by the delay at the next stop.
- Stops missing from a TripUpdate take the nearest predicted stop's delay.

There is one addition to §4.4: **reports more than 150 m (bus) or 250 m (ferry) from the shape are ignored.** TransLink attaches a vehicle to its next trip while it is still driving there or parked at a layover. Three of the seven buses did this (13–26 reports each, up to 3.6 km off the route).

`test/estimator.test.ts` holds 11 unit tests, one per rule, plus blending, ghost, off-route and both options. They all pass, and `tsc --strict` is clean.

### Replay and measures (`src/replay.ts`)
- **Position error (the §1.6 measure):** taken at each new vehicle report. The estimate for the report's timestamp is computed from the data of earlier polls only and compared with the reported position (great-circle distance). The horizon is the time since the previous report: median 30 s, p90 37 s.
- **Rider view (recorded, not a gate):** at every poll, the position the screen would show against the true position, interpolated between the reports on either side (along the route). This includes the feed's report lag.
- **Variants:**
  - `plan`, §4.4 as written;
  - `floor=report`, which projects at or ahead of the previous report rather than the estimate;
  - `blend speed`, where on the first leg after a report the speed is the mean of the "predicted arrival" speed and the speed observed between the last two reports, with the same never-early rule;
  - `observed speed`, the same with observed speed only;
  - versions fed every 2nd or 4th report, for longer horizons;
  - a baseline that simply holds the vehicle at its last report.

Reproduce from the repository root (`pack.py` needs an unzipped static GTFS; `results.json` is the committed output):

```bash
backend/.venv/bin/python spikes/s2/record.py --minutes 60 --out <dir> "<trip_id>" ...
python3 spikes/s2/pack.py --gtfs <unzipped SEQ_GTFS> --rec <dir> --date 2026-11-29 --out spikes/s2/recordings
cd spikes/s2 && npm install && npm run typecheck && npm test && npm run replay
```

## 2. Trips recorded

| File | Route | Toward | Mode | Reports* | Notes |
| --- | --- | --- | --- | --- | --- |
| `F1_39405788` | F1 | Northshore Hamilton | CityCat ↓ | 106 | Wheel 16:42 → Story Bridge 17:00; **real 265 s feed gap** 17:19:37–17:24:02 |
| `F1_39405762` | F1 | Northshore Hamilton | CityCat ↓ | 113 | Wheel 16:52 → Story Bridge 17:10 |
| `F1_39405804` | F1 | Northshore Hamilton | CityCat ↓ | 92 | Wheel 17:13 → Story Bridge 17:34 (crossing falls inside a recorder pause) |
| `F1_39405765` | F1 | Northshore Hamilton | CityCat ↓ | 77 | Wheel 17:23; recording ended before the bridge |
| `F1_39405778` | F1 | Northshore Hamilton | CityCat ↓ | 102 | Already past the Wheel; Story Bridge 16:44 |
| `F1_39405864` | F1 | UQ St Lucia | CityCat ↑ | 112 | Story Bridge 16:58 → Wheel 17:16 |
| `100_39802045` | 100 | Forest Lake Village | Bus | 121 | Busway and suburbs |
| `199_39802102` | 199 | West End Ferry | Bus | 122 | 26 reports off route before the trip started |
| `204_39802058` | 204 | Fortitude Valley | Bus | 131 | |
| `306_39802008` | 306 | Nudgee | Bus | 140 | |
| `345_39802112` | 345 | Aspley Hypermarket | Bus | 99 | 18 reports off route (layover) |
| `444_39802020` | 444 | Moggill | Bus | 119 | Late throughout (median +6.7 min) |
| `61_39802094` | 61 | Ashgrove Village | Bus | 110 | 13 reports off route |

\* Distinct vehicle reports. All 13 files total **1.9 MB**, so they are committed (`recordings/`). One CityCat trip-hour is about 100 KB, far below the "about 1 MB a trip" assumed in §4.8.

## 3. Results

### 3.1 Position error, estimate against the next report (target: median ≤ 40 m, p90 ≤ 120 m)

| Variant | CityCat median / p90 (n = 587) | Bus median / p90 (n = 775) | All median / p90 |
| --- | --- | --- | --- |
| Hold at last report (no estimator) | 60.0 / 303.9 | 104.0 / 373.6 | 87.3 / 332.5 |
| **§4.4 as written (`plan`)** | 30.5 / **131.0** ✗ | 58.0 / 181.1 ✗ | 44.2 / 157.2 |
| `floor=report` | 30.5 / 121.4 ✗ | 58.2 / 159.5 ✗ | 42.5 / 143.1 |
| **`floor=report` + blend speed (recommended)** | **28.5 / 90.4 ✓** | 56.5 / 169.4 ✗ | 39.6 / 135.3 |
| `floor=report` + observed speed | 27.2 / 93.1 ✓ | 54.4 / 205.6 ✗ | 39.6 / 155.2 |
| plan, every 2nd report (≈60 s horizon) | 37.5 / 157.8 | 66.1 / 197.5 | 50.9 / 184.9 |
| recommended, every 2nd report | 33.9 / 140.6 | 71.8 / 208.1 | 52.7 / 192.2 |
| plan, every 4th report (≈2 min horizon) | 47.4 / 224.2 | 76.7 / 222.7 | 64.8 / 223.3 |

Per trip (median / p90 in metres, `plan` → recommended):

| Trip | plan | recommended | | Trip | plan | recommended |
| --- | --- | --- | --- | --- | --- | --- |
| F1 39405788 ↓ | 28.0 / 101.7 | 21.1 / 90.6 | | 100 | 63.4 / 198.6 | 63.8 / 212.7 |
| F1 39405762 ↓ | 30.6 / 100.3 | 31.0 / 77.2 | | 199 | 46.7 / 140.4 | 48.7 / 114.2 |
| F1 39405804 ↓ | 34.4 / 176.1 | 26.5 / 120.6 | | 204 | 53.5 / 154.1 | 56.5 / 148.6 |
| F1 39405765 ↓ | 28.5 / 104.6 | 31.7 / 83.6 | | 306 | 60.6 / 172.6 | 53.9 / 176.6 |
| F1 39405778 ↓ | 42.3 / 143.8 | 33.3 / 97.3 | | 345 | 97.7 / 223.8 | 73.8 / 187.2 |
| F1 39405864 ↑ | 29.7 / 126.8 | 28.7 / 77.5 | | 444 | 46.5 / 164.1 | 56.0 / 196.6 |
| | | | | 61 | 34.3 / 155.6 | 33.0 / 121.1 |

**Rider view** (recommended variant, the displayed position at each poll against the interpolated true position along the route; recorded, not a gate): **CityCat median 31.6 m, p90 168.8 m; bus median 101.2 m, p90 277.5 m.** This is larger because what the rider sees is extrapolated over the report lag plus the time since the poll, about 26–56 s.

What the errors are made of:
- **CityCats.** The ferry shapes are coarse: 209 points for 21.6 km of river. A CityCat report lies a median 14 m (p90 42 m) off its shape, which sets a floor under the straight-line error. Along the route the plan's error is median 22 m. The p90 comes from long fast legs (Regatta → North Quay, Hawthorne → Teneriffe). There the CityCat cruises at 10–12 m/s and arrives earlier than TransLink predicts, so a speed taken from the predicted arrival lags behind. Blending in the observed speed fixes most of this.
- **The plan's projection rule locks in overshoot.** "At or ahead of the current `s`", read as the dead-reckoned estimate, means that whenever the estimate runs ahead of the vehicle, the next report is clamped to the estimate and the overshoot becomes the new anchor. Example: CityCat 39405762 was waiting at Regatta at 16:42:37, but a prediction update had already moved the estimate 238 m on, and the report could not pull it back. The next report forced a reset. Projecting from the previous *report* removes this without letting GPS noise move the state backwards.
- **Buses** stop at lights and for passengers without warning, and the feed has no speed. Over a 30 s horizon that is up to ±250 m whatever the model. The estimator still halves the error of simply holding the last report (median 104 → 57 m, p90 374 → 169 m), but no variant gets near 40/120.

### 3.2 Feed cadence and gaps
- **Each vehicle's report changes about every 30 s** (spacing median 30 s, p90 36 s). The plan's "refresh every 10–20 s" holds for the feed as a whole, not for each vehicle. Polling faster than every 15 s would gain nothing.
- **Report lag** (fetch time minus report timestamp): median 26.3 s, p10 18.3 s, p90 36.4 s, max 56 s. This is consistent with the plan's "6–36 s", but the typical value is near the top of that range.
- **Data gaps of 2 minutes or more:** one real gap, on downstream CityCat 39405788, 17:19:37–17:24:02 (265 s), past New Farm, after it had passed Story Bridge. During it the estimator showed ESTIMATED for 12 polls and kept moving. This is the real LIVE → ESTIMATED change §4.8 asks for, but it falls after the bridge, not between the Wheel and the bridge.
- A second real gap, probably longer, hit downstream CityCat 39405804 between the Wheel and the bridge: it sent no new report from 17:22:48 until at least the start of the recorder pause at 17:27:51, which is 5 minutes or more. When it ended is hidden by the pause (next report 17:34:36), so it is not counted above.
- TransLink returned no errors in 211 polls. The second recorder logged 2 failed polls, which were the laptop's DNS failing as it woke from sleep.
- Polls with no vehicle for a running trip happened mostly before the trip had a vehicle assigned (39405765: 76 polls before its first report).

### 3.3 Delays (predicted minus scheduled arrival at the next stop, every poll)

| | n | p10 | median | p90 | max |
| --- | --- | --- | --- | --- | --- |
| CityCat | 1,216 | −136 s | **+1 s** | +158 s | +368 s |
| Bus | 1,421 | −96 s | +87 s | +398 s | +645 s |

CityCat delays by minute: < −2 min 12%, −2 to 0 min 29%, 0 to +2 min 44%, +2 to +4 min 12%, over +4 min 2%. CityCats often run *early* against their timetable (39405762 was 0–4.7 min early for the whole trip).

### 3.4 CityCat speed and the downstream run
- **Speed between reports while moving:** distance-weighted average 5.9 m/s, median 5.4 m/s, p90 11.1 m/s (open reaches). Including dwells, whole trips average 3.4–4.3 m/s.
- **Wheel of Brisbane (abeam) → under Story Bridge, downstream:** **18.1 min** (39405788) and **17.7 min** (39405762), over 3.45 km along the route, including the stops at South Bank, QUT Gardens Point and Riverside. The 20.4 min for 39405804 is interpolated across a recorder pause and is not reliable. At 4×, this stretch of a Replay lasts about 4.5 minutes.
- **Under Story Bridge:** 4.4–6.2 m/s. The "overhead" window (|s − s_cross| ≤ 60 m) lasted **22 s and 27 s** on the two clean downstream passes, 19 s (39405778) and 23 s upstream. This confirms §4.7's "about 20 seconds". Howard Smith Wharves terminal is 198 m past the crossing, so its dwell does not stretch the card.
- Landmarks used, from OpenStreetMap through Overpass: the Wheel of Brisbane (node 2512789117, which lies 132 m from the F1 shape) and the Story Bridge cantilever (way 507264554), whose two ends serve as the `span`.

### 3.5 On-time position (`s_ghost`) and the 3D ghost (§1.5)
Measured at every poll on the CityCats, the ghost's distance ahead of the shown vehicle is as follows:
- median +124 m, |lead| median 266 m;
- 10th percentile −229 m (**behind the vehicle 25% of the time**, under the bottom overlay);
- 90th percentile +1,136 m;
- **more than 600 m ahead 25% of the time**;
- within ±150 m of the vehicle 36% of the time.

The delays are small in time but large in distance, because CityCats move fast between terminals: 2–3 minutes late on the Regatta → North Quay leg already puts the on-time position 1–1.5 km ahead.

On-screen size of a 25 × 6 m CityCat ghost, for the follow camera at zoom 16.5 and 60° pitch, with MapLibre's 36.87° field of view (CSS px, width × length):

| Ahead | Safari tab (664 px tall) | Full screen (844 px tall) |
| --- | --- | --- |
| at the vehicle | 8 × 17 | 8 × 17 |
| +124 m (median) | 7 × 13 | 7 × 14 |
| +500 m | 5 × 7 | 5.5 × 8 (matches §1.5's "6 × 8 px") |
| +1,000 m | 3.7 × 3.6 | 4.2 × 4.6 |
| +1,136 m (p90) | 3.5 × 3.1 | 3.9 × 4.0 |
| +1,500 m | off the top | off the top |

**What this means for §1.5:** about a third of the time the 3D ghost would overlap the vehicle, a quarter of the time it would be hidden behind the vehicle under the overlay, and a quarter of the time it would be a speck of 5 px or less or off the screen. The track bar shows all three cases clearly. **Recommendation: drop the 3D ghost from M7** and keep the on-time track bar. If it is ever revisited, it needs the off-screen arrow and the fixed-size label that §1.5 already lists.

## 4. Changes the design plan needs

1. **§4.4 step 1:** project each report onto the nearest point at or ahead of the **previous report's** `s`, not the current estimate. Keep the screen from moving backwards in the display layer: when a report lands behind the shown position, hold the shown position until the estimate catches up, rather than blending backwards.
2. **§4.4 dead reckoning:** on the first leg after a report, use the mean of the "reach the next stop at its predicted arrival" speed and the speed observed between the last two reports. Keep "never past the next stop before its predicted arrival". This takes the CityCat p90 from 131 m to 90 m.
3. **§4.4, new rule:** ignore reports more than 150 m (bus) or 250 m (ferry) from the shape. A vehicle is attached to its next trip while still driving to it or sitting at a layover. Until a report lands on the route, place the vehicle from the predictions alone.
4. **§1.6:**
   - The CityCat targets stand (median ≤ 40 m, p90 ≤ 120 m) and decide M6.
   - **Propose bus targets of median ≤ 60 m, p90 ≤ 180 m, recorded, not a gate** (measured 56.5 / 169.4 m). **Owner to confirm.**
   - Define the measure precisely: the estimate at the report's own timestamp, made from earlier polls only, against the reported position (great-circle).
   - Record the rider-view figure alongside it (CityCat 31.6 / 168.8 m).
5. **Feed facts to correct:** each vehicle reports about every 30 s, not 10–20 s, and the lag is typically 26 s (p90 36 s, max 56 s). What the rider sees is therefore extrapolated over about 26–56 s, which the ETA range bar and the "90 s live" limit should allow for.
6. **§4.4 `s_ghost` / §4.5 API:** TripUpdates drop a stop once it is passed. When a vehicle runs early, the ghost is behind it, so it needs the scheduled time of at least the previous stop. The prototype falls back to the static timetable. M6.2's `GET /api/v1/trips/{trip_id}` should include the stop just passed (or each stop's scheduled time) along with the remaining stops.
7. **§1.5:** drop the 3D ghost from M7 (see 3.5).
8. **§4.7:** speed (4.4–6.2 m/s) and the "overhead" duration (19–27 s) are confirmed. Mark that assumption [V].
9. **§4.8:**
   - A recording is about 100 KB per CityCat trip-hour, not 1 MB.
   - The Replay candidates are 39405788 (Wheel → bridge plus a real 265 s gap later in the trip) and 39405762 (cleanest Wheel → bridge run).
   - If the demo needs a gap *between* the Wheel and the bridge, 39405804 had one (5 min or more, from 17:22:48), but its end was lost to the recorder pause. Record again on a machine that stays awake, or let the Replay run on to the later gap on 39405788. A gap must never be faked.
10. **Recording practice:** run the recorder on a machine that cannot sleep (lid open, on power), or on a small always-on host. The replay detects pauses, but they cost data, here the bridge pass of 39405765.

## 5. Limits
- One Sunday afternoon hour, not a weekday peak. Bus delays and errors are likely worse at weekday peaks. CityCat traffic on the river does not vary much by day.
- Seven buses and six CityCats, all on route F1; other ferry routes (F11–F24 cross-river) were not recorded.
- The true position is the report itself, which carries GPS error (median 3 m off the shape for buses, 14 m for ferries, partly the coarse ferry shape).
- The arrival-time error measure in §1.6 (recorded, not a gate) was not computed. It needs a destination stop per trip, and it mostly measures TransLink's own predictions.

## 6. Files
- `record.py`, `pack.py`: recorder and packer (Python, using the backend's settings and decoder).
- `src/geo.ts`, `src/estimator.ts`: the estimator prototype for M6.2. `src/recording.ts`: the recording format.
- `src/replay.ts`: the measurements. `src/debug.ts`, `src/ghostdebug.ts`: per-trip traces.
- `test/estimator.test.ts`: the §4.4 rules.
- `recordings/*.json`: 13 trips, 1.9 MB. `results.json`: every number in this report.
