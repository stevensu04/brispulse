"""Remember the stop each trip has just passed (Ride Mode design §4.4 and §4.5).

TransLink drops a stop from a trip's update once the vehicle has left it. The Ride
view's on-time position needs the scheduled time of at least that stop when a vehicle
runs early, and the live-only deployment never reads ``stop_times.txt``. So when a new
TripUpdates snapshot replaces the old one, the leading stops that disappeared are
noticed here and the last of them is kept on the trip, with its final prediction (whose
time minus delay is the scheduled time).

Only trips still in the current feed keep anything, and each keeps one stop, so nothing
accumulates (Architecture §19 still holds).
"""

import dataclasses

from brispulse.realtime.model import FeedSnapshot, StopPrediction, TripState


def _same_stop(a: StopPrediction, b: StopPrediction) -> bool:
    if a.stop_sequence is not None and b.stop_sequence is not None:
        return a.stop_sequence == b.stop_sequence
    return a.stop_id == b.stop_id


def _dropped_count(old: tuple[StopPrediction, ...], new: tuple[StopPrediction, ...]) -> int:
    """How many of the old update's leading stops are gone from the new one."""
    if not old or not new:
        return 0
    first = new[0]
    for index, prediction in enumerate(old):
        if _same_stop(prediction, first):
            return index
    # The new update's first stop was not listed before. With stop sequences on both
    # sides, every old stop before it has been passed (for example after a feed gap).
    sequence = first.stop_sequence
    if sequence is None or any(p.stop_sequence is None for p in old):
        return 0
    passed = 0
    for prediction in old:
        if prediction.stop_sequence is None or prediction.stop_sequence >= sequence:
            break
        passed += 1
    return passed


def _is_behind(stop: StopPrediction, first: StopPrediction | None) -> bool:
    """The remembered stop still lies before the update's first listed stop."""
    if first is None or stop.stop_sequence is None or first.stop_sequence is None:
        return True
    return stop.stop_sequence < first.stop_sequence


def passed_stop(old: TripState | None, new: TripState) -> StopPrediction | None:
    """The stop ``new`` most recently passed, judged against the previous update."""
    if old is None:
        return new.passed_stop
    dropped = _dropped_count(old.predictions, new.predictions)
    stop = old.predictions[dropped - 1] if dropped else old.passed_stop
    first = new.predictions[0] if new.predictions else None
    if stop is None or not _is_behind(stop, first):
        return None
    return stop


def carry_passed_stops(
    previous: FeedSnapshot[TripState] | None, current: FeedSnapshot[TripState]
) -> FeedSnapshot[TripState]:
    """``current`` with each trip's ``passed_stop`` filled in from ``previous``."""
    if previous is None or not previous.items:
        return current
    old_by_trip = {trip.trip_id: trip for trip in previous.items}
    changed = False
    items: list[TripState] = []
    for trip in current.items:
        stop = passed_stop(old_by_trip.get(trip.trip_id), trip)
        if stop != trip.passed_stop:
            trip = dataclasses.replace(trip, passed_stop=stop)
            changed = True
        items.append(trip)
    return dataclasses.replace(current, items=tuple(items)) if changed else current
