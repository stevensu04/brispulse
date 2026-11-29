// A trip endpoint answer (`GET /api/v1/trips/{trip_id}`, as extended in M6.1), for the
// live-source and snapshot tests.
import type { Envelope, TripDetail } from "../../api/client";

type StopOut = NonNullable<TripDetail["realtime"]>["stops"][number];

export function stopOut(partial: Partial<StopOut> = {}): StopOut {
  return {
    stop: { stop_id: "317584", name: "South Bank 1 and 2 ferry terminal" },
    stop_sequence: 9,
    arrival_time: "2026-11-29T16:52:40+10:00",
    arrival_delay_s: 40,
    departure_time: "2026-11-29T16:53:00+10:00",
    departure_delay_s: 60,
    lat: -27.4727,
    lon: 153.0202,
    scheduled_arrival_time: "2026-11-29T16:52:00+10:00",
    scheduled_departure_time: "2026-11-29T16:52:00+10:00",
    ...partial,
  };
}

export function tripEnvelope(data: Partial<TripDetail> | null = {}, generatedAt = "2026-11-29T16:50:15+10:00"): Envelope<TripDetail> {
  return {
    data:
      data === null
        ? null
        : {
            trip_id: "39405762-BCC 26_27-44484",
            in_schedule: true,
            route: { route_id: "F1-18", short_name: "F1", long_name: "CityCat", mode: "ferry" },
            headsign: "Northshore Hamilton",
            realtime: {
              relationship: "SCHEDULED",
              scheduled_start: "2026-11-29T16:30:00+10:00",
              running: true,
              vehicle_id: "V1",
              updated_at: "2026-11-29T16:50:00+10:00",
              predicted_delay_s: 40,
              delay_implausible: false,
              stops: [stopOut()],
              passed_stop: stopOut({
                stop: { stop_id: "317593", name: "Regatta ferry terminal" },
                stop_sequence: 8,
                arrival_time: "2026-11-29T16:47:30+10:00",
                departure_time: "2026-11-29T16:48:00+10:00",
                arrival_delay_s: 30,
                departure_delay_s: 60,
                scheduled_arrival_time: "2026-11-29T16:47:00+10:00",
                scheduled_departure_time: "2026-11-29T16:47:00+10:00",
              }),
            },
            vehicle: {
              vehicle_id: "V1",
              lat: -27.479999542,
              lon: 153.019001007,
              reported_at: "2026-11-29T16:49:50+10:00",
              fresh: true,
            },
            shape_id: "F10287",
            static_version: 1795881433,
            ...data,
          },
    meta: {
      generated_at: generatedAt,
      feeds: {
        trip_updates: {
          state: "live",
          source_timestamp: "2026-11-29T16:50:05+10:00",
          fetched_at: "2026-11-29T16:50:10+10:00",
          age_seconds: 10,
          anomaly: false,
        },
      },
      static_version: null,
      notes: [],
    },
  };
}
