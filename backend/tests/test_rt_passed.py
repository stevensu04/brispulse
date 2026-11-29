"""Remembering the stop each trip has just passed (``brispulse.realtime.passed``)."""

import dataclasses

from brispulse.realtime.collector import LiveStateHolder
from brispulse.realtime.model import FeedName, FeedSnapshot, FeedStats, StopPrediction, TripState
from brispulse.realtime.passed import carry_passed_stops, passed_stop


def stop(stop_id: str, sequence: int | None, delay: int = 60) -> StopPrediction:
    return StopPrediction(stop_id, sequence, 1_000 + delay, delay, 1_000 + delay, delay)


def trip_state(*stops: StopPrediction, trip_id: str = "T1") -> TripState:
    return TripState(
        trip_id=trip_id,
        route_id="R1",
        mode="ferry",
        start_date=None,
        start_time_s=None,
        relationship="scheduled",
        vehicle_id="V1",
        timestamp=None,
        next_stop_delay_s=None,
        delay_implausible=False,
        predictions=stops,
        matched=True,
    )


def snapshot(*trips: TripState, feed: FeedName = FeedName.TRIP_UPDATES) -> FeedSnapshot[TripState]:
    return FeedSnapshot(feed, 0, 0.0, trips, FeedStats(len(trips), len(trips), {}), 1)


A, B, C, D = stop("A", 1), stop("B", 2), stop("C", 3), stop("D", 4)


class TestPassedStop:
    def test_a_new_trip_has_none(self) -> None:
        assert passed_stop(None, trip_state(A, B)) is None

    def test_nothing_dropped_keeps_nothing(self) -> None:
        assert passed_stop(trip_state(A, B), trip_state(A, B)) is None

    def test_the_last_dropped_stop_is_kept(self) -> None:
        assert passed_stop(trip_state(A, B, C), trip_state(C, D)) == B

    def test_a_feed_gap_past_every_listed_stop_keeps_the_last_of_them(self) -> None:
        # Seen in S2: a 265 s gap, after which the update starts beyond the old stops.
        assert passed_stop(trip_state(A, B), trip_state(D)) == B

    def test_without_stop_sequences_stops_are_matched_by_id(self) -> None:
        old = trip_state(stop("A", None), stop("B", None))

        assert passed_stop(old, trip_state(stop("B", None))) == stop("A", None)
        # An unknown first stop without sequences cannot be judged.
        assert passed_stop(old, trip_state(stop("Z", None))) is None

    def test_the_remembered_stop_carries_over_until_another_is_dropped(self) -> None:
        old = dataclasses.replace(trip_state(C, D), passed_stop=B)

        assert passed_stop(old, trip_state(C, D)) == B
        assert passed_stop(old, trip_state(D)) == C

    def test_a_stop_listed_again_is_no_longer_passed(self) -> None:
        old = dataclasses.replace(trip_state(C, D), passed_stop=B)

        assert passed_stop(old, trip_state(B, C, D)) is None

    def test_a_trip_with_no_stops_left_keeps_its_last_passed_stop(self) -> None:
        old = dataclasses.replace(trip_state(D), passed_stop=C)

        assert passed_stop(old, trip_state()) == C


class TestCarryPassedStops:
    def test_nothing_before_returns_the_snapshot_unchanged(self) -> None:
        current = snapshot(trip_state(A, B))

        assert carry_passed_stops(None, current) is current

    def test_each_trip_is_judged_against_its_own_previous_update(self) -> None:
        previous = snapshot(trip_state(A, B), trip_state(C, D, trip_id="T2"))
        current = snapshot(trip_state(B), trip_state(C, D, trip_id="T2"))

        carried = carry_passed_stops(previous, current)

        assert [t.passed_stop for t in carried.items] == [A, None]

    def test_the_holder_fills_it_in_when_trip_updates_are_published(self) -> None:
        holder = LiveStateHolder()

        holder.publish(snapshot(trip_state(A, B)))
        holder.publish(snapshot(trip_state(B)))

        trip_updates = holder.current.trip_updates
        assert trip_updates is not None
        assert trip_updates.items[0].passed_stop == A
