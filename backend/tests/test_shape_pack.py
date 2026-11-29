"""Ride Mode's route shape pack (``python -m brispulse.tools.build_shape_pack``)."""

import datetime as dt
import gzip
import json
from pathlib import Path

import httpx2
import pytest

from brispulse.gtfs_static import fetch
from brispulse.gtfs_static.parse import GtfsFormatError
from brispulse.realtime.zip_reference import ZipReferenceHolder, static_version_id
from brispulse.tools.build_shape_pack import (
    build_pack,
    download_and_write,
    encode_polyline,
    main,
    read_shapes,
)
from tests.gtfs_fixture import build_zip_bytes, open_zip, write_zip
from tests.test_live_only import HEADERS, PUBLISHED, SETTINGS, FakeSchedule

SHAPES = (
    "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled\n"
    # SH1 listed out of order: the sequence decides.
    "SH1,40.7,-120.95,2,\n"
    "SH1,38.5,-120.2,1,\n"
    "SH1,43.252,-126.453,3,\n"
    "SH2,-27.47,153.02,1,\n"
    "SH2,-27.48,153.03,2,\n"
)
SOURCE = fetch.Download(
    path=Path("feed.zip"),
    sha256="ab" * 32,
    size_bytes=1,
    remote=fetch.RemoteInfo(etag='"v1"', last_modified=PUBLISHED),
)


class TestEncodePolyline:
    def test_the_reference_example(self) -> None:
        # The worked example in Google's encoded polyline documentation.
        points = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]

        assert encode_polyline(points) == "_p~iF~ps|U_ulLnnqC_mqNvxq`@"

    def test_brisbane_coordinates_round_trip_within_a_metre(self) -> None:
        points = [(-27.470123, 153.021987), (-27.475557, 153.030001)]

        assert decode(encode_polyline(points)) == [(-27.47012, 153.02199), (-27.47556, 153.03)]

    def test_no_points_is_an_empty_string(self) -> None:
        assert encode_polyline([]) == ""


class TestReadShapes:
    def test_points_come_in_sequence_order(self) -> None:
        shapes, skipped = read_shapes(open_zip({"shapes.txt": SHAPES}))

        assert shapes["SH1"] == [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]
        assert shapes["SH2"] == [(-27.47, 153.02), (-27.48, 153.03)]
        assert skipped == 0

    def test_unusable_rows_are_skipped_and_counted(self) -> None:
        text = (
            "﻿shape_pt_sequence , shape_id,shape_pt_lon,shape_pt_lat\n"
            "1,A,153.02,-27.47\n"
            "\n"
            "2,A,east,-27.48\n"  # not a number
            "3,A,153.03,-97\n"  # out of range
            "4,,153.03,-27.48\n"  # no shape ID
            "5,A\n"  # cut short
        )

        shapes, skipped = read_shapes(open_zip({"shapes.txt": text}))

        assert shapes == {"A": [(-27.47, 153.02)]}
        assert skipped == 4

    def test_a_missing_file_or_column_is_an_error(self) -> None:
        with pytest.raises(GtfsFormatError, match=r"shapes\.txt is missing"):
            read_shapes(open_zip())
        with pytest.raises(GtfsFormatError, match=r"lacks required column.*shape_pt_sequence"):
            read_shapes(open_zip({"shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon\n"}))


class TestBuildPack:
    def test_the_pack_carries_the_backends_version_and_every_shape(self) -> None:
        now = dt.datetime(2026, 11, 29, 3, 0, tzinfo=dt.UTC)

        pack, skipped = build_pack(open_zip({"shapes.txt": SHAPES}), SOURCE, now)

        assert pack == {
            "version": int(PUBLISHED.timestamp()),
            "published_at": "2026-11-13T19:45:24+00:00",
            "generated_at": "2026-11-29T03:00:00+00:00",
            "precision": 5,
            "shape_count": 2,
            "point_count": 5,
            "attribution": pack["attribution"],
            "shapes": {"SH1": "_p~iF~ps|U_ulLnnqC_mqNvxq`@", "SH2": pack["shapes"]["SH2"]},
        }
        assert pack["attribution"].startswith("Contains Translink data")
        assert decode(pack["shapes"]["SH2"]) == [(-27.47, 153.02), (-27.48, 153.03)]
        assert skipped == 0

    def test_without_a_publication_time_the_version_comes_from_the_hash(self) -> None:
        source = fetch.Download(Path("x"), "0000beef" + "0" * 56, 1, fetch.RemoteInfo(None, None))

        pack, _ = build_pack(open_zip({"shapes.txt": SHAPES}), source)

        assert pack["version"] == 0xBEEF == static_version_id(source.remote, source.sha256)
        assert pack["published_at"] is None

    def test_a_file_with_no_usable_shape_is_an_error(self) -> None:
        empty = "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n"

        with pytest.raises(GtfsFormatError, match="no usable shapes"):
            build_pack(open_zip({"shapes.txt": empty}), SOURCE)


class TestDownloadAndWrite:
    def test_the_version_matches_what_the_live_only_backend_reports(self, tmp_path: Path) -> None:
        schedule = FakeSchedule(build_zip_bytes({"shapes.txt": SHAPES}))
        client = httpx2.Client(transport=httpx2.MockTransport(schedule.handle))
        out = tmp_path / "dist-pages" / "shapes.json"

        summary = download_and_write(SETTINGS, out, client)

        holder: ZipReferenceHolder = schedule.holder()
        holder.refresh()
        assert holder.current is not None
        pack = json.loads(out.read_text())
        assert pack["version"] == summary.version == holder.current.version_id
        assert (summary.shape_count, summary.point_count, summary.skipped_rows) == (2, 5, 0)
        body = out.read_bytes()
        assert summary.raw_bytes == len(body)
        assert summary.gzip_bytes == len(gzip.compress(body, compresslevel=9, mtime=0))
        assert HEADERS["Last-Modified"].startswith("Fri, 13 Nov 2026")

    def test_a_failed_download_is_reported(self, tmp_path: Path) -> None:
        schedule = FakeSchedule()
        schedule.status = 503
        client = httpx2.Client(transport=httpx2.MockTransport(schedule.handle))

        with pytest.raises(fetch.FetchError, match="HTTP 503"):
            download_and_write(SETTINGS, tmp_path / "shapes.json", client)


class TestCommandLine:
    def test_a_local_zip(self, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
        feed = write_zip(tmp_path / "feed.zip", {"shapes.txt": SHAPES})
        out = tmp_path / "out" / "shapes.json"

        assert main(["--file", str(feed), "--out", str(out)]) == 0

        assert json.loads(out.read_text())["shape_count"] == 2
        assert "2 shapes, 5 points" in capsys.readouterr().out

    def test_a_feed_without_shapes_fails(self, tmp_path: Path) -> None:
        feed = write_zip(tmp_path / "feed.zip")

        assert main(["--file", str(feed), "--out", str(tmp_path / "shapes.json")]) == 1
        assert not (tmp_path / "shapes.json").exists()


def decode(encoded: str, precision: int = 5) -> list[tuple[float, float]]:
    """A plain decoder, to check the encoder against."""
    values: list[int] = []
    index = 0
    while index < len(encoded):
        result = shift = 0
        while True:
            byte = ord(encoded[index]) - 63
            index += 1
            result |= (byte & 0x1F) << shift
            shift += 5
            if byte < 0x20:
                break
        values.append(~(result >> 1) if result & 1 else result >> 1)
    points: list[tuple[float, float]] = []
    lat = lon = 0
    for d_lat, d_lon in zip(values[::2], values[1::2], strict=True):
        lat += d_lat
        lon += d_lon
        points.append(
            (round(lat / 10**precision, precision), round(lon / 10**precision, precision))
        )
    return points
