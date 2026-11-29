# Replay recordings

Recorded trips for Ride Mode's replay data source and the Replay page (design plan §4.8). M6.5's Pages build copies this folder to GitHub Pages; the M6.2 estimator tests read the same files.

| File | Trip | What it shows |
| --- | --- | --- |
| `citycat-1.json` | F1 39405762, downstream to Northshore Hamilton | The cleanest Wheel of Brisbane → Story Bridge run (16:52 → 17:10, 17.7 min) |
| `citycat-2.json` | F1 39405788, downstream to Northshore Hamilton | Wheel → bridge in 18.1 min (16:42 → 17:00), then a real 265 s feed gap (17:19:37-17:24:02) that turns LIVE into ESTIMATED |

Both were recorded by spike S2 on Sunday 2026-11-29 (Brisbane time) from TransLink's GTFS-Realtime feeds, polled every 15 s, in the `brispulse-s2-recording/1` format (`frontend/src/ride/recording.ts`). Each file carries its own shape and stops, so a replay never depends on the current shape pack.

The recording laptop slept once, 17:27:45-17:35:19 (a 454 s gap between polls), in both files. That is not a feed gap; the replay source lists them as `pauses`, and the Replay page must not present them as a loss of signal. A gap is never faked.

Contains Translink data © State of Queensland (Department of Transport and Main Roads), licensed under Creative Commons Attribution 4.0.
