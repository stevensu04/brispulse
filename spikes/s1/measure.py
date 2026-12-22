"""Spike S1: what does keeping each trip's shape_id cost the live-only reference?

Builds the live-only reference from a real TransLink schedule zip three ways, each in a
fresh process so every run starts with a clean heap:

- ``baseline``: the reference exactly as ``main`` builds it (commit 27fe053), with the
  trip loop copied verbatim below, so it does no shape work at all;
- ``shapes_dictreader``: main's code with the shape ID added in the most direct way
  (the same ``csv.DictReader`` loop, plus ``trip_shapes``); copied below;
- ``shapes``: the reference as this branch builds it, through the service's own
  ``brispulse.realtime.zip_reference.build_reference``: shapes kept, and the trip loop
  reading rows as lists instead of through ``csv.DictReader``.

Each child process reports the wall time of ``build_reference`` (the part of start-up
the change touches; the download is identical in both cases), resident memory after
the reference is built and garbage-collected, peak resident memory, and counts.

Usage (from the repository root, with the backend's environment)::

    python spikes/s1/measure.py --zip spikes/s1/data/SEQ_GTFS.zip --runs 5

Inside the production image, on Render's free-plan limits::

    docker run --rm --cpus=0.1 --memory=512m -v "$PWD/spikes/s1:/spike" \\
        brispulse:s1 python /spike/measure.py --zip /spike/data/SEQ_GTFS.zip \\
        --out /spike/results/docker-0.1cpu.json
"""

from __future__ import annotations

import argparse
import gc
import hashlib
import json
import os
import platform
import resource
import statistics
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

VARIANTS = ("baseline", "shapes_dictreader", "shapes")


# --- memory probes ------------------------------------------------------------------


def _proc_status_kib(field: str) -> int | None:
    try:
        with open("/proc/self/status") as handle:
            for line in handle:
                if line.startswith(field + ":"):
                    return int(line.split()[1])
    except OSError:
        return None
    return None


def rss_mib() -> float | None:
    """Current resident set size. Linux reads /proc; macOS asks ps."""
    kib = _proc_status_kib("VmRSS")
    if kib is None and sys.platform == "darwin":
        out = subprocess.run(
            ["ps", "-o", "rss=", "-p", str(os.getpid())],
            check=False,
            capture_output=True,
            text=True,
        )
        kib = int(out.stdout.strip()) if out.returncode == 0 else None
    return None if kib is None else kib / 1024


def peak_rss_mib() -> float:
    kib = _proc_status_kib("VmHWM")
    if kib is not None:
        return kib / 1024
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # ru_maxrss is bytes on macOS, KiB on Linux.
    return peak / (1024 * 1024) if sys.platform == "darwin" else peak / 1024


def deep_size_mib(mapping: dict[str, str]) -> float:
    """The dict itself plus each distinct value once (keys are shared with trip_headsigns)."""
    values = {id(v): v for v in mapping.values()}
    return (sys.getsizeof(mapping) + sum(sys.getsizeof(v) for v in values.values())) / 2**20


# --- main's code, verbatim, with an optional direct shape_id -------------------------


def main_build_reference(zf: Any, source: Any, keep_shapes: bool) -> Any:
    """``build_reference`` and ``read_trip_headsigns`` as they are on main (27fe053).

    With ``keep_shapes`` the same loop also keeps each trip's interned shape ID: the
    straightforward version of the change, before the loop was made faster.
    """
    from brispulse.gtfs_static.parse import (
        GtfsFormatError,
        _dict_rows,
        _text,
        read_feed_info,
        read_routes,
        read_stops,
    )
    from brispulse.realtime.reference import Reference, RouteInfo, StopInfo
    from brispulse.realtime.zip_reference import _version_id

    shapes: dict[str, str] = {}

    def read_trip_headsigns(zf: Any, route_ids: set[str]) -> dict[str, str | None]:
        headsigns: dict[str, str | None] = {}
        for raw in _dict_rows(zf, "trips.txt", {"trip_id", "route_id"}):
            trip_id = _text(raw["trip_id"])
            if trip_id is None or _text(raw["route_id"]) not in route_ids:
                continue
            headsigns.setdefault(trip_id, _text(raw.get("trip_headsign")))
        return headsigns

    def read_trip_headsigns_with_shapes(zf: Any, route_ids: set[str]) -> dict[str, str | None]:
        headsigns: dict[str, str | None] = {}
        for raw in _dict_rows(zf, "trips.txt", {"trip_id", "route_id"}):
            trip_id = _text(raw["trip_id"])
            if trip_id is None or trip_id in headsigns or _text(raw["route_id"]) not in route_ids:
                continue
            headsigns[trip_id] = _text(raw.get("trip_headsign"))
            shape_id = _text(raw.get("shape_id"))
            if shape_id is not None:
                shapes[trip_id] = sys.intern(shape_id)
        return headsigns

    reader = read_trip_headsigns_with_shapes if keep_shapes else read_trip_headsigns
    routes, _ = read_routes(zf)
    stops, _ = read_stops(zf)
    headsigns = reader(zf, {route.route_id for route in routes})
    if not routes or not stops or not headsigns:
        raise GtfsFormatError("schedule has no routes, stops or trips")
    info = read_feed_info(zf)
    return Reference(
        version_id=_version_id(source.remote, source.sha256),
        routes={
            r.route_id: RouteInfo(r.short_name, r.long_name, r.mode, r.color, r.text_color)
            for r in routes
        },
        trip_headsigns={
            trip_id: sys.intern(headsign) if headsign else None
            for trip_id, headsign in headsigns.items()
        },
        stops={s.stop_id: StopInfo(s.name, s.lat, s.lon) for s in stops},
        published_at=source.remote.last_modified,
        feed_start_date=info.start_date,
        feed_end_date=info.end_date,
        **({"trip_shapes": shapes} if keep_shapes else {}),
    )


def digest(mapping: Any) -> str:
    """A fingerprint of a mapping's contents, to show the variants agree."""
    return hashlib.sha256(json.dumps(sorted(mapping.items())).encode()).hexdigest()[:16]


# --- one measured run (child process) -----------------------------------------------


def child(variant: str, zip_path: Path) -> dict[str, Any]:
    import datetime as dt
    import zipfile

    from brispulse.gtfs_static import fetch
    from brispulse.realtime.zip_reference import build_reference

    builders = {
        "baseline": lambda zf, source: main_build_reference(zf, source, keep_shapes=False),
        "shapes_dictreader": lambda zf, source: main_build_reference(zf, source, True),
        "shapes": build_reference,
    }
    builder = builders[variant]
    source = fetch.Download(
        path=zip_path,
        sha256="0" * 64,
        size_bytes=zip_path.stat().st_size,
        remote=fetch.RemoteInfo(etag=None, last_modified=dt.datetime.now(dt.UTC)),
    )
    gc.collect()
    rss_before = rss_mib()
    cpu0, wall0 = time.process_time(), time.perf_counter()
    # As in ZipReferenceHolder.refresh: open the zip, build, close.
    with zipfile.ZipFile(zip_path) as zf:
        reference = builder(zf, source)
    wall, cpu = time.perf_counter() - wall0, time.process_time() - cpu0
    gc.collect()
    rss_after = rss_mib()
    shapes = dict(getattr(reference, "trip_shapes", {}) or {})
    return {
        "variant": variant,
        "build_s": wall,
        "build_cpu_s": cpu,
        "rss_before_mib": rss_before,
        "rss_after_mib": rss_after,
        "rss_held_mib": None if rss_before is None else rss_after - rss_before,
        "peak_rss_mib": peak_rss_mib(),
        "trips": len(reference.trip_headsigns),
        "trips_with_shape": len(shapes),
        "distinct_shapes": len(set(shapes.values())),
        "distinct_shape_objects": len({id(v) for v in shapes.values()}),
        "trip_shapes_deep_mib": deep_size_mib(shapes),
        "headsigns_digest": digest(reference.trip_headsigns),
        "shapes_digest": digest(shapes),
    }


# --- the driver (parent process) ----------------------------------------------------


def run_child(variant: str, zip_path: Path, env: dict[str, str]) -> dict[str, Any]:
    out = subprocess.run(
        [sys.executable, __file__, "--child", variant, "--zip", str(zip_path)],
        capture_output=True,
        text=True,
        env=env,
        check=True,
    )
    return json.loads(out.stdout.strip().splitlines()[-1])


def summarise(results: list[dict[str, Any]]) -> dict[str, Any]:
    by = {v: [r for r in results if r["variant"] == v] for v in VARIANTS}
    keys = ("build_s", "build_cpu_s", "rss_after_mib", "rss_held_mib", "peak_rss_mib")
    med = {
        v: {k: statistics.median(r[k] for r in rows) for k in keys if rows[0][k] is not None}
        for v, rows in by.items()
    }
    deltas = {
        f"{v}_minus_baseline": {k: med[v][k] - med["baseline"][k] for k in med[v]}
        for v in VARIANTS[1:]
    }
    last = by["shapes"][-1]
    digests = {
        v: {(r["headsigns_digest"], r["shapes_digest"]) for r in rows} for v, rows in by.items()
    }
    return {
        "median": med,
        "delta": deltas,
        # All variants name the same trips; both shape variants keep the same shapes.
        "outputs_agree": (
            len({h for d in digests.values() for h, _ in d}) == 1
            and digests["shapes"] == digests["shapes_dictreader"]
        ),
        "counts": {
            k: last[k]
            for k in (
                "trips",
                "trips_with_shape",
                "distinct_shapes",
                "distinct_shape_objects",
            )
        },
        "trip_shapes_deep_mib": last["trip_shapes_deep_mib"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--zip", type=Path, required=True, help="TransLink SEQ_GTFS.zip")
    parser.add_argument("--runs", type=int, default=5, help="runs per variant (>= 3)")
    parser.add_argument("--label", default=platform.node(), help="environment label")
    parser.add_argument("--out", type=Path, help="write raw results and summary as JSON")
    parser.add_argument("--child", choices=VARIANTS, help=argparse.SUPPRESS)
    args = parser.parse_args()

    if args.child:
        print(json.dumps(child(args.child, args.zip)))
        return

    env = dict(os.environ)
    backend = Path(__file__).resolve().parent.parent.parent / "backend"
    if backend.is_dir():  # a checkout; inside the image brispulse is already installed
        env["PYTHONPATH"] = str(backend) + os.pathsep + env.get("PYTHONPATH", "")
    results: list[dict[str, Any]] = []
    for i in range(args.runs):
        # Rotate the order so drift (thermal, page cache) does not favour one variant.
        order = VARIANTS[i % 3 :] + VARIANTS[: i % 3]
        for variant in order:
            r = run_child(variant, args.zip, env)
            r["run"] = i + 1
            results.append(r)
            held = r["rss_held_mib"]
            print(
                f"run {i + 1} {variant:17s} build {r['build_s']:6.2f}s "
                f"(cpu {r['build_cpu_s']:5.2f}s)  rss after {r['rss_after_mib']:6.1f} MiB  "
                f"held {held if held is None else round(held, 1)} MiB  "
                f"peak {r['peak_rss_mib']:6.1f} MiB",
                file=sys.stderr,
                flush=True,
            )
    summary = summarise(results)
    report = {
        "label": args.label,
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "cpu_count": os.cpu_count(),
        "runs_per_variant": args.runs,
        "zip_bytes": args.zip.stat().st_size,
        "results": results,
        "summary": summary,
    }
    print(json.dumps(summary, indent=2))
    if args.out:
        args.out.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
