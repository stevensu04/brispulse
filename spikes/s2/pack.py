"""Phase 0 spike S2: turn ``record.py`` output into one self-contained JSON file per trip.

Each file holds the trip's static description (route, headsign, shape polyline, stops
with scheduled times) and every poll of the recording, so it replays on its own with
no GTFS download. Run from the repository root:

    python3 spikes/s2/pack.py --gtfs <unzipped SEQ_GTFS folder> --rec <record.py --out> \
        --date 2026-11-29 --out spikes/s2/recordings

Static file formats are the GTFS ones (trips, stop_times, stops, shapes, routes).
"""

import argparse
import csv
import datetime as dt
import json
from pathlib import Path
from zoneinfo import ZoneInfo

SERVICE_TZ = ZoneInfo("Australia/Brisbane")


def gtfs_time(service_midnight: float, value: str) -> int:
    hours, minutes, seconds = (int(part) for part in value.split(":"))
    return int(service_midnight + hours * 3600 + minutes * 60 + seconds)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gtfs", required=True, type=Path)
    parser.add_argument(
        "--rec",
        required=True,
        type=Path,
        action="append",
        help="record.py output folder; repeat to append a later recording of some trips",
    )
    parser.add_argument("--date", required=True, help="service date, YYYY-MM-DD")
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()

    recs = [(set(json.loads((d / "trips.json").read_text())), [json.loads(line) for line in (d / "samples.jsonl").open()]) for d in args.rec]
    wanted = set().union(*(trip_ids for trip_ids, _ in recs))
    # GTFS times count from noon minus 12 h; Brisbane has no daylight saving.
    day = dt.date.fromisoformat(args.date)
    midnight = dt.datetime(day.year, day.month, day.day, tzinfo=SERVICE_TZ).timestamp()

    with (args.gtfs / "routes.txt").open(newline="") as f:
        routes = {row["route_id"]: row for row in csv.DictReader(f)}
    trips = {}
    with (args.gtfs / "trips.txt").open(newline="") as f:
        for row in csv.DictReader(f):
            if row["trip_id"] in wanted:
                trips[row["trip_id"]] = row
    stop_times: dict[str, list[dict]] = {trip_id: [] for trip_id in trips}
    with (args.gtfs / "stop_times.txt").open(newline="") as f:
        for row in csv.DictReader(f):
            if row["trip_id"] in stop_times:
                stop_times[row["trip_id"]].append(row)
    stop_ids = {row["stop_id"] for rows in stop_times.values() for row in rows}
    stops = {}
    with (args.gtfs / "stops.txt").open(newline="") as f:
        for row in csv.DictReader(f):
            if row["stop_id"] in stop_ids:
                stops[row["stop_id"]] = row
    shape_ids = {trip["shape_id"] for trip in trips.values()}
    shapes: dict[str, list[tuple[int, float, float]]] = {shape_id: [] for shape_id in shape_ids}
    with (args.gtfs / "shapes.txt").open(newline="") as f:
        for row in csv.DictReader(f):
            if row["shape_id"] in shapes:
                shapes[row["shape_id"]].append(
                    (int(row["shape_pt_sequence"]), float(row["shape_pt_lat"]), float(row["shape_pt_lon"]))
                )

    args.out.mkdir(parents=True, exist_ok=True)
    for trip_id, trip in sorted(trips.items()):
        route = routes[trip["route_id"]]
        points = sorted(shapes[trip["shape_id"]])
        # Polls of this trip: each later recording only extends the earlier ones.
        polls: list[dict] = []
        for trip_ids, rec_polls in recs:
            if trip_id in trip_ids:
                after = polls[-1]["t"] if polls else -1.0
                polls.extend(p for p in rec_polls if p["t"] > after)
        samples = []
        previous: dict = {}
        for poll in polls:
            record = poll["trips"].get(trip_id, {})
            sample = {"t": poll["t"]}
            for key in ("vp_ts", "tu_ts", "vp_error", "tu_error"):
                if key in poll:
                    sample[key] = poll[key]
            # Unchanged since the previous poll: a flag instead of a copy (most polls
            # repeat, since reports change about every 30 s).
            if "v" in record:
                if record["v"] == previous.get("v"):
                    sample["v_same"] = 1
                else:
                    sample["v"] = record["v"]
            if "u" in record:
                if record["u"] == previous.get("u") and record.get("u_ts") == previous.get("u_ts"):
                    sample["u_same"] = 1
                else:
                    sample["u"] = record["u"]
                    sample["u_ts"] = record.get("u_ts")
            previous = record
            samples.append(sample)
        document = {
            "format": "brispulse-s2-recording/1",
            "label": f"REPLAY · recorded {args.date}",
            "trip_id": trip_id,
            "route_id": trip["route_id"],
            "route_short_name": route["route_short_name"],
            "route_type": int(route["route_type"]),
            "headsign": trip["trip_headsign"],
            "direction_id": int(trip["direction_id"]),
            "service_date": args.date,
            "shape_id": trip["shape_id"],
            # [lat, lon] pairs, 5 decimals (about 1 m).
            "shape": [[round(lat, 5), round(lon, 5)] for _, lat, lon in points],
            "stops": [
                {
                    "seq": int(row["stop_sequence"]),
                    "stop_id": row["stop_id"],
                    "name": stops[row["stop_id"]]["stop_name"],
                    "lat": float(stops[row["stop_id"]]["stop_lat"]),
                    "lon": float(stops[row["stop_id"]]["stop_lon"]),
                    "sched_arr": gtfs_time(midnight, row["arrival_time"]),
                    "sched_dep": gtfs_time(midnight, row["departure_time"]),
                }
                for row in sorted(stop_times[trip_id], key=lambda r: int(r["stop_sequence"]))
            ],
            "sample_fields": {
                "t": "fetch time (Unix s)",
                "v": "vehicle report: lat, lon, ts (report time), seq, status, id",
                "u": "stop updates: [stop_sequence, stop_id, arrival, departure,"
                " arrival_delay, departure_delay, schedule_relationship]",
                "v_same / u_same": "1 when v / u is unchanged since the previous sample:"
                " carry the previous value forward",
            },
            "samples": samples,
        }
        name = f"{route['route_short_name']}_{trip_id.split('-')[0]}.json"
        (args.out / name).write_text(json.dumps(document, separators=(",", ":"), ensure_ascii=False))
        print(name, len(points), "shape points", sum("v" in s for s in samples), "vehicle samples")


if __name__ == "__main__":
    main()
