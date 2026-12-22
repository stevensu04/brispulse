# Spikes S3 and S4: device test page

Phase 0 of `BRISPULSE-RIDE-MODE-DESIGN.md` (§6) asks two questions that only the real phones can answer:

| Spike | Question | Go if |
| --- | --- | --- |
| S3 3D layer on the phones | One test landmark (20,000 triangles) and the zone's building extrusions, measured on both iPhones | iPhone 13 Pro holds ≥ 30 fps for 10 minutes |
| S4 Wake Lock in a Safari tab | Wake Lock in a normal Safari tab, re-acquired after locking and unlocking the screen and after switching apps | The lock holds for 30 minutes and comes back after each interruption |

**Page:** https://stevensu04.github.io/brispulse/ (HTTPS, because Wake Lock needs a secure context).

## What the page does

- **Map:** MapLibre GL JS 6.18.0 (the version in `frontend/package.json`) with OpenFreeMap's Positron style, and a light-grey `fill-extrusion` layer on `building` from zoom 14, using `render_height` and `render_min_height` (brighter with height, §3.4).
- **three.js 0.186.1 custom layer** in local metres around the origin (153.0275, −27.4725) (§3.7). x is east, y is up, z is south; one matrix converts local metres to MapLibre's mercator units, so nothing is scaled by hand.
  - **Wheel of Brisbane:** the owner's model (`assets/wheel-of-brisbane.glb`, 1,028 triangles, 5 meshes, one material), standing on the ground at OSM node 2512789117 (153.0208953, −27.4753229). Its face points to the nearest point of the river centreline, a bearing of about 53°, so the wheel's plane runs along the bank. The pink dot marks the node.
  - **Synthetic test landmark:** a torus knot of exactly 20,000 triangles (250 × 40 segments), orange, in the City Botanic Gardens inside the Gardens Point bend (153.0306, −27.4768).
  - Ambient light plus one directional light from the north-north-east.
- **Stress run:** the camera follows the Brisbane River centreline (OSM ways 27165909 and 29124796, clipped to the MVP zone, 5.81 km) downstream, from Kurilpa past the Wheel, around Gardens Point, along Kangaroo Point and under Story Bridge. One pass takes 10 minutes (9.7 m/s); a 30-minute run goes down, back up and down again.
  - Pitch 60°. Zoom swings between 15.5 and 17.5 on a 2-minute cycle (the follow camera's range, §5.2).
  - The river point sits in the lower part of the screen, like a follow camera that shows what lies ahead.
  - The view sways ±40° around the direction of travel on a 50-second cycle. Without it, a portrait phone on the river centreline sees mostly water: the Wheel stands about 230 m from the centreline and would never be in view. The sway makes the run somewhat heavier than a fixed follow camera, so it errs on the safe side for a go/no-go.
  - Starting a run hides the panel (tap **Show** to see the log) and turns the Wake Lock on, so the screen cannot lock in the middle of a run.
- **HUD (top left):**
  - fps averaged over the last 5 s, counted from MapLibre's `render` events (one per frame drawn);
  - average and worst frame time;
  - three.js draw calls and triangles from `renderer.info`;
  - rendered building count (polygon parts from `queryRenderedFeatures` on the extrusion layer; OpenFreeMap merges many buildings into one feature, §3.4 and S5, so parts are the meaningful number);
  - elapsed time, camera, canvas size and pixel ratio, errors.
- **During a run, every 10 s** the log records fps over those 10 s, the worst frame, building parts, three.js draw calls and triangles, and zoom. Counting buildings takes tens of milliseconds, so the frame after a count is left out of the frame-time figures (it still counts towards fps).
- **At the end:** median and minimum of the 10-s fps samples, mean over the run, frames over 50 ms, and the verdict for the iPhone 13 Pro criterion (PASS when every 10-s sample is ≥ 30 fps). If the page is hidden during a run (screen locked, app switched), the run is marked invalid.
- **S4 panel:** shows whether `navigator.wakeLock` exists. The toggle requests a `screen` lock and requests it again on every `visibilitychange` back to visible. Every event is logged with a timestamp: toggle, requested, granted, re-acquired, released, failed (with the error name), visibility changes, and any gap of more than 5 s in which the page did not run. It also shows the current hold, the longest continuous hold and counts.
- **Copy results** copies one plain-text summary: device label, user agent, screen and canvas size, the run's start time and numbers with every 10-s sample, and the Wake Lock state and events. If copying is blocked, the text appears in a box to copy by hand.

Test-only URL parameters, not needed for the procedure: `?pr=2` forces a pixel ratio (the default is the phone's, 3× on both iPhones); `?mins=1` shortens a run.

Tiles are fetched only as the map is viewed, like any map page; nothing is downloaded ahead, as OpenFreeMap's terms require.

## Before testing (each phone)

1. Note the iOS version (Settings → General → About).
2. **Turn Low Power Mode off.** In Low Power Mode Safari limits pages to 30 fps, which would fail S3 on its own.
3. Leave Safari's feature flags at their defaults. By default Safari draws pages at up to 60 fps even on the 120 Hz screens, so 60 fps is the ceiling on both phones.
4. **Set Auto-Lock to 30 seconds** (Settings → Display & Brightness → Auto-Lock). If the Wake Lock does not work, the screen then goes dark within 30 seconds, so a failure cannot go unnoticed.
5. Unplug the charger. Note the battery level, the network (Wi-Fi or mobile data) and whether the phone feels warm.
6. Open https://stevensu04.github.io/brispulse/ in Safari (a normal tab, not added to the home screen). Type the phone's name into the device label box (for example `iPhone 13 Pro`); the page remembers it.

## S4: Wake Lock (about 10 minutes plus the 30-minute hold)

1. Reload the page. The S4 panel should say `navigator.wakeLock: available`.
2. Turn on **Keep screen on**. The log should show `requested (toggle on)` and `granted`.
3. Leave the phone untouched for 2 minutes. The screen must stay on.
4. **Lock and unlock:** press the side button to lock, wait about 10 s, unlock and return to Safari. The log should show `released`, `visibility → hidden`, `visibility → visible`, `requested (visible again)` and `re-acquired`. Then leave the phone untouched for 1 minute: the screen must stay on.
5. **Switch apps:** swipe up to the home screen, open another app for about 10 s, then come back to Safari. Expect the same events, then leave it for 1 minute: the screen must stay on.
6. Optionally switch to another Safari tab and back, and note what happens.
7. The 30-minute hold is covered by the 30-minute run below (the run keeps the lock on). It can also be done on its own: leave the page open with the toggle on for 30 minutes without touching it. **Longest** in the status line must reach 30:00 and the results then say `30-min hold criterion: PASS`.

If the screen goes dark in any of the steps where it should stay on, note the step and the time; the log shows what happened.

## S3: 10-minute stress run

1. Do this right after S4 on the same page load, so the results carry both. Check that **errors** in the HUD says `none`.
2. Check the Wheel's placement (this also answers S6's "placed correctly on the map"):
   - tap **View Wheel**: the Wheel stands on South Bank by the river, next to Clem Jones Promenade, with its face to the river;
   - tap **Wheel from above**: it stands over the pink dot;
   - tap **View test landmark**: the orange knot stands in the Botanic Gardens.
   Each of these buttons hides the panel so the map fills the screen; take a screenshot of each, then tap **Show** to bring the panel back.
3. Tap **Start 10-min run**. Put the phone down on a table, screen up. Do not touch it for 10 minutes: a touch moves the map, and locking or switching apps invalidates the run.
4. When the run ends, the panel comes back with the median and minimum fps and the verdict. Tap **Copy results** and paste the text into the chat.
5. **iPhone 13 Pro, recommended:** tap **Start 30-min run** and leave it for 30 minutes. This is both the S4 30-minute hold and the budget in §5.1 (≥ 30 fps sustained over 30 minutes, phone warm). Tap **Copy results** at the end and paste it.

On the iPhone 18 Pro the S3 run is a smoke test: the budget there is 60 fps (§5.1), but only the iPhone 13 Pro gates M6.

**What to paste back for each phone:** the copied results text after the 10-minute run, and again after the 30-minute run if you did one; the three screenshots from step 2; the iOS version, battery level at start and end, network, whether the phone felt hot, and anything unexpected in S4.

## Results

Fill in after the tests (or paste the copied text below each heading).

### iPhone 13 Pro

| Item | Value |
| --- | --- |
| iOS version | |
| Date, start time, network, battery start → end | |
| S3 10-min run: median / min fps | |
| S3 frames over 50 ms, worst frame | |
| S3 max three.js draw calls / triangles, max building parts | |
| **S3 go (≥ 30 fps for 10 min)** | |
| 30-min run: median / min fps | |
| S4 `navigator.wakeLock` available | |
| S4 lock/unlock: re-acquired, screen stayed on | |
| S4 app switch: re-acquired, screen stayed on | |
| **S4 30-min hold** | |
| Wheel placement (S6) | |

### iPhone 18 Pro

| Item | Value |
| --- | --- |
| iOS version | |
| Date, start time, network, battery start → end | |
| S3 10-min run: median / min fps | |
| S3 frames over 50 ms, worst frame | |
| S3 max three.js draw calls / triangles, max building parts | |
| S4 `navigator.wakeLock` available | |
| S4 lock/unlock: re-acquired, screen stayed on | |
| S4 app switch: re-acquired, screen stayed on | |
| S4 30-min hold | |

### Notes

## Deployment

`.github/workflows/pages-spike.yml` runs on pushes to `claude/spike-s3s4-*` branches that touch this folder or the workflow, and on `workflow_dispatch`. It uploads this folder with `actions/upload-pages-artifact` and publishes it with `actions/deploy-pages`. `actions/deploy-pages` publishes only the artifact of its own run, so the page stays live only until something else is deployed to Pages: another spike branch, or M6's `pages.yml` (§4.8), which replaces it for good.
