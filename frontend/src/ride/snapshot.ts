// One trip's state as Ride Mode uses it: the extended `GET /api/v1/trips/{trip_id}`
// (design plan §4.5, built in M6.1) turned into plain numbers. Both data sources, live
// and replay, produce this, so everything downstream runs the same way on either.
//
// All times are Unix seconds on the feed's clock (see `LiveTripSource` for how the
// browser's clock is corrected to it). Every field the API may send as null stays null
// here: nothing is filled in with a guess.

import type { Envelope, TripDetail } from "../api/client";

export type Mode = "bus" | "ferry";

export interface TripStop {
  /** Order along the trip. Null when TransLink sent none: such a stop cannot be ordered. */
  seq: number | null;
  stopId: string;
  name: string | null;
  /** Null when the schedule does not know the stop: it cannot be placed on the shape. */
  lat: number | null;
  lon: number | null;
  /** Predicted times and delays from the TripUpdate. */
  arr: number | null;
  dep: number | null;
  arrDelay: number | null;
  depDelay: number | null;
  /** Timetabled times (predicted minus delay). Null when TransLink sent no delay. */
  schedArr: number | null;
  schedDep: number | null;
}

export interface TripVehicle {
  lat: number;
  lon: number;
  /** The report's own timestamp: when the vehicle was there. */
  reportedAt: number;
  /** The server's verdict: false means older than its 90 s freshness limit. */
  fresh: boolean;
}

export interface TripSnapshot {
  tripId: string;
  /** When this snapshot reached the client (feed clock). */
  receivedAt: number;
  mode: Mode;
  routeShortName: string | null;
  headsign: string | null;
  vehicle: TripVehicle | null;
  /** When TransLink produced the predictions; null when there are none. */
  predictionsAt: number | null;
  /** Stops still ahead, as TransLink lists them, in order. Empty without real-time data. */
  stops: TripStop[];
  /** The stop just passed. Null after a cold start of the backend (M6.1 known limit). */
  passedStop: TripStop | null;
  shapeId: string | null;
  staticVersion: number | null;
}

type StopOut = NonNullable<TripDetail["realtime"]>["stops"][number];

/** ISO 8601 date-time to Unix seconds; null stays null (and so does an unreadable value). */
export function unixSeconds(iso: string | null | undefined): number | null {
  if (iso == null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms / 1000 : null;
}

/**
 * The estimator's limits come in two sets (§4.4): ferries get the wider off-route
 * distance. Any other mode, or none, uses the bus limits; rail and tram are M7.
 */
export function modeOf(apiMode: string | null | undefined): Mode {
  return apiMode === "ferry" ? "ferry" : "bus";
}

function stopFromApi(stop: StopOut): TripStop {
  return {
    seq: stop.stop_sequence,
    stopId: stop.stop.stop_id,
    name: stop.stop.name,
    lat: stop.lat,
    lon: stop.lon,
    arr: unixSeconds(stop.arrival_time),
    dep: unixSeconds(stop.departure_time),
    arrDelay: stop.arrival_delay_s,
    depDelay: stop.departure_delay_s,
    schedArr: unixSeconds(stop.scheduled_arrival_time),
    schedDep: unixSeconds(stop.scheduled_departure_time),
  };
}

/** Turns one answer of the trip endpoint into a snapshot. */
export function snapshotFromTrip(envelope: Envelope<TripDetail>, receivedAt: number): TripSnapshot | null {
  const trip = envelope.data;
  if (trip === null) return null;
  const realtime = trip.realtime;
  const vehicle = trip.vehicle;
  const reportedAt = vehicle ? unixSeconds(vehicle.reported_at) : null;
  return {
    tripId: trip.trip_id,
    receivedAt,
    mode: modeOf(trip.route?.mode),
    routeShortName: trip.route?.short_name ?? null,
    headsign: trip.headsign,
    vehicle:
      vehicle && reportedAt !== null
        ? { lat: vehicle.lat, lon: vehicle.lon, reportedAt, fresh: vehicle.fresh }
        : null,
    // The trip's own update time, else the feed's (both may be missing).
    predictionsAt: realtime
      ? (unixSeconds(realtime.updated_at) ?? unixSeconds(envelope.meta.feeds.trip_updates?.source_timestamp))
      : null,
    stops: realtime ? realtime.stops.map(stopFromApi) : [],
    passedStop: realtime?.passed_stop ? stopFromApi(realtime.passed_stop) : null,
    shapeId: trip.shape_id,
    staticVersion: trip.static_version,
  };
}
