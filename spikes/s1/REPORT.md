# Spike S1: what does keeping `shape_id` per trip cost?

Ride Mode design, Phase 0 (`BRISPULSE-RIDE-MODE-DESIGN.md` §6, row S1; §3.3; §4.5 item 1).
Measured 2026-11-29 against the TransLink static schedule published 2026-11-28 15:57 GMT.

## Verdict: **GO**

| Go criterion | Limit | Measured (0.1 CPU, 512 MB, real image) | Result |
| --- | --- | --- | --- |
| Extra memory | ≤ 30 MB | **+7.5 MiB** (in-process and whole container) | Pass, 4× under |
| Extra wake time | ≤ 3 s | **−2.8 s** to build the reference; **−3.2 s** to schedule loaded; −5.0 s to all feeds live | Pass: start-up gets *faster* |

Wake time goes down, not up, because the branch also rewrites the one loop it touches
(see "What changed"). Without that rewrite the change still passes, but with a thin
margin: **+2.0 s** to build the reference (in-process) and **+1.2 s** to schedule loaded
(end to end) on 0.1 CPU, against a 3 s limit, on a CPU that is probably faster than
Render's. The rewrite was the clear choice, so the branch takes it.

## What changed (branch `claude/spike-s1-shape-id-cde5f3`)

- `Reference` gains `trip_shapes: Mapping[str, str]` (trip ID → shape ID), defaulting to
  an empty dict so the database path and every test fixture are unchanged.
- `zip_reference.build_reference` fills it from the new
  `parse.read_trip_headsigns_and_shapes`, which reads `trips.txt` once for both headsigns
  and shapes. It replaces `read_trip_headsigns`, whose only caller was that function.
- Storage follows §3.3: each distinct shape ID is `sys.intern`ed, so 182,570 trips share
  2,922 string objects, and the dict's keys are the same string objects as
  `trip_headsigns`' keys. What is added is one dict table (about 7.3 MiB for 182,570
  entries) plus 2,922 short strings (about 0.15 MiB).
- The trip loop reads rows with `csv.reader` and column indexes instead of
  `csv.DictReader`. DictReader builds a dict for every one of the 182,570 rows; skipping
  that makes the loop about 35% cheaper than main's loop *with* the shape work included.
  Behaviour is the same, checked two ways: identical output on the real feed (the
  measurement script compares SHA-256 digests of `trip_headsigns` and `trip_shapes`
  across variants: `outputs_agree: true` on every run), and new unit tests for column
  order, BOM, whitespace, blank and short rows, repeated trips, unknown routes, missing
  optional columns and missing required columns.
- No API response, schema or other feature changes. `openapi.json` is untouched.

Tests: `tests/test_live_only.py::TestScheduleFromZip::test_each_trip_keeps_its_shape_id`
(a trip's `shape_id` survives the live-only reference, and two trips on one shape share
one string) and `tests/test_gtfs_parse.py::TestTripHeadsignsAndShapes` (6 cases).
All 414 backend tests pass; `ruff check`, `ruff format --check` and `mypy --strict` are
clean.

## Method

Three variants, all built from the same zip:

| Variant | What it is |
| --- | --- |
| `baseline` | `main` at 27fe053: `build_reference` and `read_trip_headsigns` copied verbatim into the script (in-process test) or the image built from `git archive 27fe053` (end-to-end test) |
| `shapes_dictreader` | The direct version of the change: main's DictReader loop plus interned `trip_shapes` (the first commit of this spike; image tagged `brispulse:s1-dictreader`) |
| `shapes` | This branch as committed |

**1. In-process (`spikes/s1/measure.py`).** Each run is a fresh Python process that
imports the service, opens the zip and calls `build_reference` exactly as
`ZipReferenceHolder.refresh` does, then garbage-collects. It records wall and CPU time
for `build_reference`, resident memory before and after (Linux `/proc/self/status`
`VmRSS`, `VmHWM` for the peak), counts, and digests of the output. Variants are rotated
within each round so drift does not favour one. 5 rounds per environment; medians.

**2. End to end (`spikes/s1/e2e.py`).** Cold-starts the real production image
(`Dockerfile`, live-only, no `DATABASE_URL`) with `docker run --cpus=0.1 --memory=512m`
and times from `docker run` to: `/healthz` answering (`http`), the log line
"loaded schedule from TransLink" (`schedule`), and `/api/v1/status` showing a fetch for
every feed (`live`). Memory is `docker stats` 10 s after live. A small local server
stands in for TransLink so the 47 MB download does not add internet noise: it serves the
saved zip with the real ETag and Last-Modified, and passes the three real-time requests
through to TransLink. 5 cold starts per image, image order rotated; medians.

## Environment

- MacBook (Apple M2, 8 cores, 16 GB), macOS 26.6.2.
- Docker Desktop 29.7.2, Linux VM `6.12.76-linuxkit` aarch64, 8 CPUs, 7.75 GiB.
- Image: `python:3.12-slim` (CPython 3.12.16), built from the project `Dockerfile`.
- Native: CPython 3.12.5 (the backend's virtual environment).
- `--cpus=0.1` is a CFS quota (10 ms of CPU per 100 ms), which is how a 0.1-CPU plan is
  normally enforced. `--memory=512m` matches Render's free plan.
- Feed: `SEQ_GTFS.zip`, 47,374,332 bytes, ETag `"0x8DF4D6844989167"`, Last-Modified
  Sat, 28 Nov 2026 15:57:13 GMT.

## Results

### Counts (this schedule)

| | |
| --- | --- |
| Trips in the reference | 182,570 |
| Trips with a `shape_id` | 182,570 (all) |
| Distinct shape IDs | 2,922 |
| Distinct shape string objects held | 2,922 (interning works) |
| `trip_shapes` size, `sys.getsizeof` of the dict + each distinct string once | 7.47 MiB |

### In-process, Docker `--cpus=0.1 --memory=512m` (medians of 5)

| Variant | Build (s) | Build CPU (s) | RSS after (MiB) | Peak RSS (MiB) |
| --- | --- | --- | --- | --- |
| baseline | 15.01 | 1.50 | 103.7 | 110.6 |
| shapes_dictreader | 17.00 | 1.70 | 111.2 | 118.1 |
| shapes | **12.20** | 1.22 | 111.2 | 118.2 |
| **shapes − baseline** | **−2.80** | −0.28 | **+7.49** | +7.60 |
| shapes_dictreader − baseline | +1.99 | +0.20 | +7.50 | +7.49 |

Raw runs (build s / RSS after MiB):

| Run | baseline | shapes_dictreader | shapes |
| --- | --- | --- | --- |
| 1 | 13.31 / 103.7 | 16.30 / 111.2 | 12.00 / 111.2 |
| 2 | 15.20 / 103.7 | 15.31 / 111.2 | 12.20 / 111.2 |
| 3 | 15.01 / 103.7 | 17.20 / 111.2 | 11.99 / 111.2 |
| 4 | 14.81 / 103.8 | 17.80 / 111.2 | 12.21 / 111.2 |
| 5 | 15.50 / 103.7 | 17.00 / 111.2 | 12.89 / 111.2 |

Memory on Linux is the same to 0.1 MiB on every run, and the +7.5 MiB matches the
`getsizeof` figure, so it is the dict table and nothing else. Wall time is almost
exactly 10× CPU time: on 0.1 CPU, **every 0.1 s of CPU at start-up costs 1 s of wake**.

### End to end: real image, cold start, `--cpus=0.1 --memory=512m` (medians of 5)

| Variant | HTTP (s) | Schedule loaded (s) | Schedule − HTTP (s) | All feeds live (s) | Container memory (MiB) |
| --- | --- | --- | --- | --- | --- |
| baseline | 23.2 | 41.6 | 18.4 | 47.0 | 115.6 |
| shapes_dictreader | 22.4 | 42.9 | 20.7 | 47.4 | 123.1 |
| shapes | 22.6 | **38.4** | 15.9 | **42.0** | **123.2** |
| **shapes − baseline** | −0.6 | **−3.2** | −2.5 | **−5.0** | **+7.6** |
| shapes_dictreader − baseline | −0.8 | +1.2 | +2.2 | +0.3 | +7.5 |

Raw runs:

| Variant | Run | HTTP | Schedule | Schedule − HTTP | Live | Memory |
| --- | --- | --- | --- | --- | --- | --- |
| baseline | 1 | 23.9 | 42.4 | 18.5 | 49.0 | 115.8 |
| baseline | 2 | 23.0 | 38.2 | 15.2 | 47.0 | 112.0 |
| baseline | 3 | 23.2 | 41.6 | 18.4 | 45.4 | 115.7 |
| baseline | 4 | 23.9 | 42.1 | 18.2 | 46.0 | 112.4 |
| baseline | 5 | 22.4 | 41.4 | 19.0 | 52.2 | 115.6 |
| shapes_dictreader | 1 | 22.8 | 42.1 | 19.3 | 46.7 | 123.3 |
| shapes_dictreader | 2 | 23.0 | 43.8 | 20.9 | 47.4 | 123.1 |
| shapes_dictreader | 3 | 22.1 | 41.7 | 19.6 | 44.4 | 125.3 |
| shapes_dictreader | 4 | 22.4 | 43.3 | 20.9 | 50.1 | 119.6 |
| shapes_dictreader | 5 | 22.2 | 42.9 | 20.7 | 50.4 | 119.6 |
| shapes | 1 | 20.8 | 35.4 | 14.7 | 39.7 | 119.7 |
| shapes | 2 | 22.5 | 38.4 | 15.9 | 40.9 | 123.5 |
| shapes | 3 | 23.5 | 39.5 | 16.0 | 42.0 | 123.2 |
| shapes | 4 | 23.8 | 40.4 | 16.6 | 44.1 | 125.0 |
| shapes | 5 | 22.6 | 38.2 | 15.6 | 42.3 | 122.8 |

The local cold start is close to what Render showed on 2026-11-17 (first answer after
23 s, as here; live 35 s after the first request, which on Render also overlaps the
host's own wake), so `--cpus=0.1` is a fair stand-in. "Live" is the noisiest mark,
because it includes the real-time fetches from TransLink; "schedule loaded" is the mark
this change affects directly.

### Native, no limits (macOS, medians of 6)

| Variant | Build (s) | RSS after (MiB) |
| --- | --- | --- |
| baseline | 0.352 | 144.0 |
| shapes_dictreader | 0.396 | 154.2 |
| shapes | 0.262 | 156.3 |

macOS resident memory is noisy (±8 MiB between runs of the same variant, from memory
compression and allocator behaviour), so use the Linux figures for memory. The time
ratios agree with Linux: the final loop is about 25% cheaper than main's.

Earlier passes, kept for the record in `results/*-first-pass-*.json`, compared main
with the DictReader version only (named `shapes` in those files). They agree with the
tables above: +7.5 MiB, +2.3 s in-process and +6.7 s end to end (3 runs, noisier).

## How Render may differ

- **Memory transfers directly.** Render runs x86-64; CPython's object sizes (dict
  entries, string headers) are the same on any 64-bit build, so +7.5 MiB holds. The
  service used 110 MiB of 512 MiB on Render; expect about 118 MiB.
- **Time scales with Render's CPU speed.** The Docker VM here ran the build at about
  1.5 s of CPU against 0.35 s native, so this M2 is not representative of a shared
  cloud core. If Render's core is slower, every figure grows in proportion, the saving
  included: the final change stays a net gain whatever the speed. The DictReader
  version, at +2.0 s here, could have crossed 3 s on a core about 1.5× slower, which is
  why the loop rewrite matters.
- Not covered: Render's own container wake (unchanged by this change), and the real
  internet download (identical in all variants).

## What should change in the design plan

1. **§3.3 and §4.5 item 1:** mark "keep `shape_id`" as done by S1 (+7.5 MiB, start-up
   faster), ready to merge as M6's first backend step. The M6 trip endpoint reads
   `reference.trip_shapes.get(trip_id)`.
2. **§3.3 counts:** the schedule published 2026-11-28 15:57 GMT has **2,922** shapes and
   **182,570** trips (the plan says 2,906 shapes; architecture §19.4 says 173,183 trips).
   The counts change with every schedule, which is one more reason for the version check
   in §3.3.
3. **§3.3 "Why a prebuilt file":** S1 supports the decision with a measured rule: on
   0.1 CPU, wall time is 10× CPU time, and the Docker VM's CPU was about 4× slower than
   the native M2. Parsing `shapes.txt` (5.2 s on a laptop) would therefore add roughly
   50 s or more to every cold start. Keep the prebuilt pack. (Inferred from the ratios,
   not measured on `shapes.txt` itself.)
4. **Add to §5 (performance budget) a start-up rule:** any new start-up work on the
   backend is costed at 10× its CPU time. A cheap rewrite like this one can pay for
   new work, so check the hot loops first.
5. **Database mode:** `load_reference` (database path) leaves `trip_shapes` empty. The
   `trips` table already has a `shape_id` column, so if the full deployment comes back,
   selecting `Trip.shape_id` there is a one-line follow-up. Not needed while the service
   is live-only.

## Reproducing

```bash
curl -sS -D spikes/s1/data/headers.txt -o spikes/s1/data/SEQ_GTFS.zip \
  https://gtfsrt.api.translink.com.au/GTFS/SEQ_GTFS.zip
docker build -t brispulse:s1 .
# In-process, on the free plan's limits:
docker run --rm --cpus=0.1 --memory=512m -v "$PWD/spikes/s1:/spike" brispulse:s1 \
  python /spike/measure.py --zip /spike/data/SEQ_GTFS.zip --runs 5 \
  --out /spike/results/docker-0.1cpu.json
# End to end (also needs an image of main, e.g. built from `git archive 27fe053`):
python spikes/s1/e2e.py --zip spikes/s1/data/SEQ_GTFS.zip \
  --headers spikes/s1/data/headers.txt --runs 5 \
  --image baseline=brispulse:s1-main --image shapes=brispulse:s1 \
  --out spikes/s1/results/e2e-0.1cpu.json
```

`spikes/s1/data/` (the zip, headers and build logs) is ignored by git. Raw results are in
`spikes/s1/results/`.
