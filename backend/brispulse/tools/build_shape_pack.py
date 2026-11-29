"""Build Ride Mode's route shape pack: ``python -m brispulse.tools.build_shape_pack``.

Downloads TransLink's static GTFS and writes every shape in ``shapes.txt`` to one JSON
file as an encoded polyline (Ride Mode design §3.3). The file is published on GitHub
Pages by ``.github/workflows/pages.yml``; the backend never parses ``shapes.txt``, which
would add tens of seconds to every cold start on a tenth of a CPU.

The pack's ``version`` is the number the live-only backend reports as the static
schedule's ``version_id`` (``/api/v1/status`` and the trip endpoint's
``static_version``), computed by the same function from the same download. The Ride
view and the daily smoke check compare the two to notice an outdated pack.

Output::

    {
      "version": 1763063124,              # = static_version on the backend
      "published_at": "2026-11-13T19:45:24+00:00",
      "generated_at": "...",
      "precision": 5,                     # polyline precision: 1e-5 degrees, about 1 m
      "shape_count": 2922,
      "point_count": 1541788,
      "attribution": "Contains Translink data ...",
      "shapes": {"<shape_id>": "<encoded polyline>", ...}
    }

Polylines use Google's encoded polyline algorithm with latitude first, the format that
common decoders (for example ``@mapbox/polyline``) read by default.
"""

import argparse
import csv
import datetime as dt
import gzip
import io
import json
import logging
import math
import sys
import tempfile
import zipfile
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx2

from brispulse.api.views import ATTRIBUTION
from brispulse.config import Settings, get_settings
from brispulse.gtfs_static import fetch
from brispulse.gtfs_static.parse import GtfsFormatError
from brispulse.realtime.zip_reference import static_version_id

logger = logging.getLogger("brispulse.tools.build_shape_pack")

PRECISION = 5
_REQUIRED = ("shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence")


def _encode_signed(value: int, out: list[str]) -> None:
    value = ~(value << 1) if value < 0 else value << 1
    while value >= 0x20:
        out.append(chr((0x20 | (value & 0x1F)) + 63))
        value >>= 5
    out.append(chr(value + 63))


def encode_polyline(points: Iterable[tuple[float, float]], precision: int = PRECISION) -> str:
    """Encode (lat, lon) points with Google's polyline algorithm."""
    factor = 10**precision
    out: list[str] = []
    previous_lat = previous_lon = 0
    for lat, lon in points:
        # Round half up, as the reference implementation's Math.round does.
        scaled_lat = math.floor(lat * factor + 0.5)
        scaled_lon = math.floor(lon * factor + 0.5)
        _encode_signed(scaled_lat - previous_lat, out)
        _encode_signed(scaled_lon - previous_lon, out)
        previous_lat, previous_lon = scaled_lat, scaled_lon
    return "".join(out)


def read_shapes(zf: zipfile.ZipFile) -> tuple[dict[str, list[tuple[float, float]]], int]:
    """Shape ID -> its points in sequence order, and the number of rows skipped.

    A row is skipped when its coordinates or sequence are not numbers, or the
    coordinates are outside the valid range. Rows of one shape may come in any order.
    """
    try:
        raw = zf.open("shapes.txt")
    except KeyError:
        raise GtfsFormatError("shapes.txt is missing from the feed") from None
    collected: dict[str, list[tuple[int, float, float]]] = {}
    skipped = 0
    with io.TextIOWrapper(raw, encoding="utf-8-sig", newline="") as handle:
        rows = csv.reader(handle)
        header = [column.strip() for column in next(rows, [])]
        missing = [column for column in _REQUIRED if column not in header]
        if missing:
            raise GtfsFormatError(f"shapes.txt lacks required column(s): {missing}")
        id_col, lat_col, lon_col, seq_col = (header.index(column) for column in _REQUIRED)
        width = max(id_col, lat_col, lon_col, seq_col) + 1
        for row in rows:
            if not row:
                continue
            if len(row) < width or not (shape_id := row[id_col].strip()):
                skipped += 1
                continue
            try:
                lat = float(row[lat_col])
                lon = float(row[lon_col])
                sequence = int(row[seq_col])
            except ValueError:
                skipped += 1
                continue
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                skipped += 1
                continue
            collected.setdefault(shape_id, []).append((sequence, lat, lon))
    shapes: dict[str, list[tuple[float, float]]] = {}
    for shape_id, points in collected.items():
        points.sort(key=lambda point: point[0])
        shapes[shape_id] = [(lat, lon) for _, lat, lon in points]
    return shapes, skipped


@dataclass(frozen=True, slots=True)
class PackSummary:
    version: int
    shape_count: int
    point_count: int
    skipped_rows: int
    raw_bytes: int
    gzip_bytes: int


def build_pack(
    zf: zipfile.ZipFile, source: fetch.Download, now: dt.datetime | None = None
) -> tuple[dict[str, Any], int]:
    """The pack as a JSON-ready dict, and the number of skipped rows."""
    shapes, skipped = read_shapes(zf)
    if not shapes:
        raise GtfsFormatError("shapes.txt holds no usable shapes")
    published = source.remote.last_modified
    pack = {
        "version": static_version_id(source.remote, source.sha256),
        "published_at": published.isoformat() if published else None,
        "generated_at": (now or dt.datetime.now(dt.UTC)).isoformat(timespec="seconds"),
        "precision": PRECISION,
        "shape_count": len(shapes),
        "point_count": sum(len(points) for points in shapes.values()),
        "attribution": ATTRIBUTION,
        "shapes": {shape_id: encode_polyline(shapes[shape_id]) for shape_id in sorted(shapes)},
    }
    return pack, skipped


def write_pack(zf: zipfile.ZipFile, source: fetch.Download, out: Path) -> PackSummary:
    pack, skipped = build_pack(zf, source)
    body = json.dumps(pack, ensure_ascii=False, separators=(",", ":")).encode()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(body)
    return PackSummary(
        version=pack["version"],
        shape_count=pack["shape_count"],
        point_count=pack["point_count"],
        skipped_rows=skipped,
        raw_bytes=len(body),
        gzip_bytes=len(gzip.compress(body, compresslevel=9, mtime=0)),
    )


def download_and_write(
    settings: Settings, out: Path, client: httpx2.Client | None = None
) -> PackSummary:
    """Download the schedule the way the live-only backend does, and write the pack."""
    with tempfile.TemporaryDirectory(prefix="brispulse-shapes-") as workdir:
        http = client or fetch.make_client(settings)
        try:
            source = fetch.download(
                http,
                settings.static_feed_url,
                Path(workdir) / "feed.zip",
                settings.static_max_download_bytes,
            )
        finally:
            if client is None:
                http.close()
        if not zipfile.is_zipfile(source.path):
            raise GtfsFormatError("downloaded file is not a zip archive")
        with zipfile.ZipFile(source.path) as zf:
            return write_pack(zf, source, out)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m brispulse.tools.build_shape_pack",
        description="Write every GTFS shape to one JSON file of encoded polylines.",
    )
    parser.add_argument("--out", type=Path, default=Path("shapes.json"), help="output file")
    parser.add_argument(
        "--file",
        type=Path,
        help=(
            "read this zip instead of downloading. Its version then comes from the file's "
            "hash and will not match the backend's"
        ),
    )
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    try:
        if args.file is not None:
            source = fetch.describe_local_file(args.file)
            with zipfile.ZipFile(source.path) as zf:
                summary = write_pack(zf, source, args.out)
        else:
            summary = download_and_write(get_settings(), args.out)
    except (fetch.FetchError, GtfsFormatError, zipfile.BadZipFile, OSError) as exc:
        logger.error("shape pack not built: %s", exc)
        return 1

    if summary.skipped_rows:
        logger.warning("skipped %d unusable shapes.txt rows", summary.skipped_rows)
    print(
        f"wrote {args.out}: version {summary.version}, {summary.shape_count} shapes, "
        f"{summary.point_count} points, {summary.raw_bytes} bytes "
        f"({summary.gzip_bytes} gzipped)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
