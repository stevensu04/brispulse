"""The fields Ride Mode adds to ``GET /api/v1/trips/{trip_id}`` (design §4.5).

Each one is nullable and must be ``null``, never ``0``, when it cannot be given. None of
the trip endpoint's earlier fields change: the existing trip panel keeps working.
"""

import dataclasses
from typing import Any

import pytest

from brispulse.api.schemas import Envelope, TripDetail
from tests.api_fixture import DEFAULT_TRIPS, DEFAULT_VEHICLES, TU, VP, Service, service_with_network
from tests.rt_fixture import NOW, REFERENCE, trip_update, vehicle

SHAPED = dataclasses.replace(REFERENCE, trip_shapes={"T1": "SH1", "T2": "SH2"})

FIELDS_BEFORE_RIDE_MODE = {"trip_id", "in_schedule", "route", "headsign", "realtime"}
STOP_FIELDS_BEFORE_RIDE_MODE = {
    "stop",
    "stop_sequence",
    "arrival_time",
    "arrival_delay_s",
    "departure_time",
    "departure_delay_s",
}


def shaped_service() -> Service:
    service = Service(reference=SHAPED)
    service.publish(VP, DEFAULT_VEHICLES)
    service.publish(TU, DEFAULT_TRIPS)
    return service


def trip(service: Service, trip_id: str = "T1") -> Any:
    return service.data(f"/api/v1/trips/{trip_id}")


class TestContract:
    def test_the_new_fields_are_added_and_none_are_taken_away(self) -> None:
        body = trip(service_with_network())

        assert set(body) == FIELDS_BEFORE_RIDE_MODE | {"vehicle", "shape_id", "static_version"}
        assert set(body["realtime"]["stops"][0]) == STOP_FIELDS_BEFORE_RIDE_MODE | {
            "lat",
            "lon",
            "scheduled_arrival_time",
            "scheduled_departure_time",
        }
        assert "passed_stop" in body["realtime"]

    def test_the_response_matches_the_published_schema_with_every_field_filled(self) -> None:
        service = shaped_service()
        service.publish(TU, (trip_update("T1", stops=(("S2", 4, 110, 110),)),), NOW + 30)

        body = service.get("/api/v1/trips/T1").json()

        detail = Envelope[TripDetail].model_validate(body).data
        assert detail is not None and detail.realtime is not None
        assert detail.vehicle is not None and detail.realtime.passed_stop is not None
        assert detail.shape_id == "SH1"

    def test_live_caching_and_freshness_rules_still_apply(self) -> None:
        response = service_with_network().get("/api/v1/trips/T1")

        assert response.headers["cache-control"] == "public, max-age=10"
        assert set(response.json()["meta"]["feeds"]) == {"vehicle_positions", "trip_updates"}


class TestVehicle:
    def test_the_trips_vehicle_with_its_position_and_report_time(self) -> None:
        vehicle_out = trip(service_with_network())["vehicle"]

        # Positions travel as 32-bit floats in GTFS-Realtime.
        assert (vehicle_out["lat"], vehicle_out["lon"]) == (
            pytest.approx(-27.47, abs=1e-5),
            pytest.approx(153.02, abs=1e-5),
        )
        assert vehicle_out == vehicle_out | {
            "vehicle_id": "V1",
            "reported_at": "2026-11-16T08:59:50+10:00",
            "fresh": True,
        }
        assert set(vehicle_out) == {"vehicle_id", "lat", "lon", "reported_at", "fresh"}

    def test_a_last_seen_vehicle_is_given_but_not_fresh(self) -> None:
        vehicle_out = trip(service_with_network(), "T3")["vehicle"]

        assert (vehicle_out["vehicle_id"], vehicle_out["fresh"]) == ("V3", False)

    def test_a_fresh_report_wins_over_a_last_seen_one(self) -> None:
        service = Service()
        service.publish(
            VP,
            (
                vehicle("OLD", trip_id="T1", age_s=400, lat=-27.0, lon=153.0),
                vehicle("NEW", trip_id="T1", age_s=20),
            ),
        )
        service.publish(TU, DEFAULT_TRIPS)

        assert trip(service)["vehicle"]["vehicle_id"] == "NEW"

    def test_null_when_no_vehicle_serves_the_trip(self) -> None:
        assert trip(service_with_network(), "T4")["vehicle"] is None

    def test_null_with_a_note_when_vehicle_positions_are_missing(self) -> None:
        service = Service()
        service.publish(TU, DEFAULT_TRIPS)

        body = service.get("/api/v1/trips/T1").json()

        assert body["data"]["vehicle"] is None
        assert any(note.startswith("vehicle_positions:") for note in body["meta"]["notes"])


class TestStops:
    def test_each_stop_has_its_position_and_timetabled_times(self) -> None:
        first, second = trip(service_with_network())["realtime"]["stops"]

        assert (first["lat"], first["lon"]) == (-27.47, 153.02)
        assert (second["lat"], second["lon"]) == (-27.48, 153.03)
        # Predicted 09:07:00 at 120 s late, so timetabled for 09:05:00.
        assert first["arrival_time"] == "2026-11-16T09:07:00+10:00"
        assert first["scheduled_arrival_time"] == "2026-11-16T09:05:00+10:00"
        assert first["scheduled_departure_time"] == "2026-11-16T09:05:00+10:00"

    def test_an_unknown_stop_has_null_coordinates_not_zero(self) -> None:
        service = Service()
        service.publish(TU, (trip_update("T1", stops=(("S404", 3, 60, 60),)),))

        (stop,) = trip(service)["realtime"]["stops"]

        assert (stop["lat"], stop["lon"]) == (None, None)
        assert stop["stop"] == {"stop_id": "S404", "name": None}

    def test_an_event_without_a_delay_has_no_timetabled_time(self) -> None:
        update = trip_update("T1", stops=(("S1", 3, 120, None),))
        update.trip_update.stop_time_update[0].arrival.ClearField("delay")
        service = Service()
        service.publish(TU, (update,))

        (stop,) = trip(service)["realtime"]["stops"]

        assert stop["arrival_time"] == "2026-11-16T09:07:00+10:00"
        assert (stop["arrival_delay_s"], stop["scheduled_arrival_time"]) == (None, None)
        assert (stop["departure_time"], stop["scheduled_departure_time"]) == (None, None)

    def test_a_delay_of_zero_is_on_time_not_missing(self) -> None:
        service = Service()
        service.publish(TU, (trip_update("T1", stops=(("S1", 3, 0, 0),)),))

        (stop,) = trip(service)["realtime"]["stops"]

        assert stop["scheduled_arrival_time"] == stop["arrival_time"]


class TestPassedStop:
    def test_null_until_a_stop_has_been_seen_dropped(self) -> None:
        assert trip(service_with_network())["realtime"]["passed_stop"] is None

    def test_the_stop_just_passed_keeps_its_last_prediction_and_timetabled_time(self) -> None:
        service = service_with_network()
        # The vehicle has left S1: TransLink's next update lists S2 only.
        service.publish(TU, (trip_update("T1", stops=(("S2", 4, 110, 110),)),), NOW + 30)

        realtime = trip(service)["realtime"]

        assert [s["stop"]["stop_id"] for s in realtime["stops"]] == ["S2"]
        assert realtime["passed_stop"] == {
            "stop": {"stop_id": "S1", "name": "First Street"},
            "stop_sequence": 3,
            "arrival_time": "2026-11-16T09:07:00+10:00",
            "arrival_delay_s": 120,
            "departure_time": "2026-11-16T09:07:10+10:00",
            "departure_delay_s": 130,
            "lat": -27.47,
            "lon": 153.02,
            "scheduled_arrival_time": "2026-11-16T09:05:00+10:00",
            "scheduled_departure_time": "2026-11-16T09:05:00+10:00",
        }

    def test_it_is_remembered_while_the_next_stop_is_unchanged(self) -> None:
        service = service_with_network()
        service.publish(TU, (trip_update("T1", stops=(("S2", 4, 110, 110),)),), NOW + 30)
        service.publish(TU, (trip_update("T1", stops=(("S2", 4, 140, 140),)),), NOW + 60)

        assert trip(service)["realtime"]["passed_stop"]["stop"]["stop_id"] == "S1"

    def test_a_trip_that_leaves_the_feed_is_forgotten(self) -> None:
        service = service_with_network()
        service.publish(TU, (trip_update("T1", stops=(("S2", 4, 110, 110),)),), NOW + 30)
        service.publish(TU, DEFAULT_TRIPS[1:], NOW + 60)
        service.publish(TU, (trip_update("T1", stops=(("S2", 4, 110, 110),)),), NOW + 90)

        assert trip(service)["realtime"]["passed_stop"] is None


class TestShapeAndVersion:
    def test_the_trips_shape_id(self) -> None:
        assert trip(shaped_service())["shape_id"] == "SH1"

    def test_null_with_a_note_when_the_schedule_has_no_shape_for_the_trip(self) -> None:
        body = service_with_network().get("/api/v1/trips/T1").json()

        assert body["data"]["shape_id"] is None
        note = "No route shape is known for this trip, so shape_id is null."
        assert note in body["meta"]["notes"]

    def test_the_static_version_is_the_one_status_reports(self) -> None:
        service = service_with_network()

        body = service.get("/api/v1/trips/T1").json()
        status = service.data("/api/v1/status")

        assert body["data"]["static_version"] == REFERENCE.version_id == 7
        assert body["meta"]["static_version"]["version_id"] == 7
        assert status["static"]["version_id"] == 7
