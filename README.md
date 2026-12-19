# BrisPulse

A Brisbane mobility intelligence platform built on TransLink's open public transport data.

<!-- The demo video goes here (design plan §6: about 50 s, vertical, captions burned in). -->

**Ride mode: ride a real Brisbane CityCat in 3D.** [**Play a recorded ride**](https://stevensu04.github.io/brispulse/replay.html?trip=citycat-1) (opens at once, no server to wake), or open **Ride** on any vehicle in the [live app](https://brispulse.onrender.com/#/map). It tells you which window to look out of, shows where the ferry would be if it were on time, and keeps going, honestly labelled, when the signal drops ([second ride](https://stevensu04.github.io/brispulse/replay.html?trip=citycat-2): a real 265-second gap in TransLink's feed).

| Measured | |
| --- | --- |
| Position error, CityCats, replaying 6 recorded trips | median **28.5 m**, 90th percentile **90.4 m** (targets 40 / 120 m) |
| Frame rate, iPhone 13 Pro, 30 minutes warm | median **60 fps**, minimum 59.6 (spike S3's 3D test page) |
| How old a vehicle report is when it arrives | median **26 s**, up to 56 s, against the 90 s "live" limit |

Built with React, MapLibre, three.js and FastAPI on free hosting (US$0 a month). Details: [Ride Mode design](BRISPULSE-RIDE-MODE-DESIGN.md) and [roadmap](BRISPULSE-IMPLEMENTATION-ROADMAP.md).

> **Status: deployed as a live-only first release** at **https://brispulse.onrender.com** (Render free web service; see [DEPLOY.md](DEPLOY.md)). The backend collects TransLink's live feeds, validates them and serves them through a JSON API; the web app shows an overview, a live map, routes, trips and alerts. It keeps no history, so it shows what is happening now and nothing about the past. The free host sleeps when idle: the first visit after a quiet spell can take one to two minutes. Progress is tracked in the [Implementation Roadmap](BRISPULSE-IMPLEMENTATION-ROADMAP.md).

## What it aims to do

Show what is happening on the South East Queensland public transport network now, which routes are delayed or disrupted, and how conditions change over time — using real data, with clear indications of how fresh and how complete that data is.

## Documents

| Document | Purpose |
| --- | --- |
| [Master Plan](BRISPULSE-MASTER-PLAN.md) | Product vision, scope and milestones |
| [Implementation Roadmap](BRISPULSE-IMPLEMENTATION-ROADMAP.md) | Actual progress |
| [Architecture](BRISPULSE-ARCHITECTURE.md) | Approved technical design |
| [Changelog](BRISPULSE-CHANGELOG.md) | Notable changes |
| [Ride Mode design](BRISPULSE-RIDE-MODE-DESIGN.md) | The 3D ride-along: architecture and plan (M6-M8) |

Deployment: [DEPLOY.md](DEPLOY.md)

Discovery (M0): [Repository Audit](BRISPULSE-REPOSITORY-AUDIT.md) · [Data Source Research](BRISPULSE-DATA-SOURCE-RESEARCH.md) · [Metrics Feasibility](BRISPULSE-METRICS-FEASIBILITY.md) · [MVP Requirements](BRISPULSE-MVP-REQUIREMENTS.md) · [Technical Handoff](BRISPULSE-TECHNICAL-HANDOFF.md)

Scripts used to verify the live feeds are in [`discovery/probes/`](discovery/probes/).

## Code

The service lives in [`backend/`](backend/) and the web app in [`frontend/`](frontend/); each has a README with setup and commands.

## Data and attribution

BrisPulse uses Translink GTFS and GTFS-Realtime data published by the State of Queensland (Department of Transport and Main Roads) under a [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/) licence. See [Translink open data](https://translink.com.au/about-translink/open-data).

BrisPulse is an independent project. It is not affiliated with or endorsed by Translink or the State of Queensland, which give no warranty about the accuracy, completeness or currency of the data.
