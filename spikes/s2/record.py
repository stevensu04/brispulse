"""Phase 0 spike S2: record TransLink's GTFS-Realtime feeds for a few chosen trips.

Polls VehiclePositions and TripUpdates every ``--interval`` seconds and appends one
compact JSON line per poll to ``<out>/samples.jsonl``, keeping only the chosen trips.
``pack.py`` later joins these samples with each trip's static shape and stops.

It reuses the backend's feed settings (``brispulse.config``) and decoder
(``brispulse.realtime.decode``). Run it from the repository root with the backend's
virtual environment:

    backend/.venv/bin/python spikes/s2/record.py --minutes 70 --out <dir> TRIP_ID ...

It talks to TransLink directly, never to the Render deployment.
"""

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))

from brispulse.config import Settings  # noqa: E402
from brispulse.realtime.decode import FeedDecodeError, decode_feed  # noqa: E402


def fetch(settings: Settings, feed: str):
    url = settings.translink_base_url.rstrip("/") + settings.realtime_path + "/" + feed
    request = urllib.request.Request(url, headers={"User-Agent": settings.user_agent})
    with urllib.request.urlopen(request, timeout=settings.realtime_timeout_seconds) as response:
        return decode_feed(response.read())


def vehicle_record(vehicle) -> dict:
    return {
        "lat": round(vehicle.position.latitude, 6),
        "lon": round(vehicle.position.longitude, 6),
        "ts": vehicle.timestamp or None,
        "seq": vehicle.current_stop_sequence if vehicle.HasField("current_stop_sequence") else None,
        "status": vehicle.current_status if vehicle.HasField("current_status") else None,
        "id": vehicle.vehicle.id or None,
    }


def stop_updates(trip_update) -> list:
    """Each stop as [sequence, stop_id, arrival, departure, arrival delay, departure delay]."""
    rows = []
    for stu in trip_update.stop_time_update:
        arrival = stu.arrival if stu.HasField("arrival") else None
        departure = stu.departure if stu.HasField("departure") else None
        rows.append(
            [
                stu.stop_sequence,
                stu.stop_id,
                (arrival.time or None) if arrival else None,
                (departure.time or None) if departure else None,
                arrival.delay if arrival and arrival.HasField("delay") else None,
                departure.delay if departure and departure.HasField("delay") else None,
                stu.schedule_relationship,
            ]
        )
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trips", nargs="+", help="trip_id values to keep")
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--minutes", type=float, default=60.0)
    parser.add_argument("--interval", type=float, default=15.0)
    args = parser.parse_args()

    settings = Settings()
    wanted = set(args.trips)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "trips.json").write_text(json.dumps(sorted(wanted)))
    samples = (args.out / "samples.jsonl").open("a")
    end = time.time() + args.minutes * 60
    polls = 0
    while time.time() < end:
        started = time.time()
        line: dict = {"t": round(started, 3), "trips": {}}
        for feed, key in (("VehiclePositions", "vp"), ("TripUpdates", "tu")):
            try:
                message = fetch(settings, feed)
            except (urllib.error.URLError, TimeoutError, OSError, FeedDecodeError) as exc:
                line[key + "_error"] = f"{type(exc).__name__}: {exc}"[:200]
                continue
            line[key + "_ts"] = message.header.timestamp
            for entity in message.entity:
                if key == "vp" and entity.HasField("vehicle"):
                    trip_id = entity.vehicle.trip.trip_id
                    if trip_id in wanted:
                        line["trips"].setdefault(trip_id, {})["v"] = vehicle_record(entity.vehicle)
                elif key == "tu" and entity.HasField("trip_update"):
                    trip_id = entity.trip_update.trip.trip_id
                    if trip_id in wanted:
                        record = line["trips"].setdefault(trip_id, {})
                        record["u"] = stop_updates(entity.trip_update)
                        record["u_ts"] = entity.trip_update.timestamp or None
        samples.write(json.dumps(line, separators=(",", ":")) + "\n")
        samples.flush()
        polls += 1
        print(
            f"{time.strftime('%H:%M:%S')} poll {polls}: {len(line['trips'])} trips,"
            f" vehicles {sum('v' in r for r in line['trips'].values())}",
            flush=True,
        )
        time.sleep(max(0.0, args.interval - (time.time() - started)))


if __name__ == "__main__":
    main()
