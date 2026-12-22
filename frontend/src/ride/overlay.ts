// The Ride overlay's model (design plan §4.2 "UI overlay", §1.5): everything the overlay
// shows, as plain values worked out from trip progress, the window-side guide and the
// data state. Pure, so it is tested without a map or React. The session recomputes it a
// few times a second and the view re-renders only when it changes.

import type { DataState, Estimate, Estimator, StopOnShape } from "./estimator";
import type { GuideCard } from "./landmarks";
import type { TripSnapshot } from "./snapshot";
import { type Arrival, type StopRef, type TripProgress, TripProgressTracker } from "./tripProgress";

/** The track bar shows this much of the route around the vehicle, metres. */
export const TRACK_WINDOW_M = 3000;
/** Where the vehicle (solid dot) sits along the bar, as a share of its length. */
export const TRACK_VEHICLE_AT = 0.35;
/** The ETA range bar's scale: this many seconds either side of the predicted arrival. */
export const ETA_SCALE_S = 240;
/** Under this delay (either way) the vehicle counts as on time, as in "on time" wording. */
export const ON_TIME_S = 30;
/** A destination banner stays this long, in milliseconds of the rider's own time. */
export const BANNER_MS = 10_000;

export interface TrackView {
  /** The vehicle along the bar, 0-1 (fixed: the route slides under it). */
  vehicle: number;
  /** The on-time position along the bar; null when hidden or off the bar. */
  ghost: number | null;
  /** Off the bar: which end it is past, so the bar can point to it. */
  ghostOff: "behind" | "ahead" | null;
  /** Stop ticks in view, 0-1. */
  ticks: number[];
  /** The route's start and end, when in view (the bar is not drawn beyond them). */
  from: number;
  to: number;
}

export interface EtaView {
  stopName: string | null;
  /** Unix seconds. */
  at: number;
  earliest: number;
  latest: number;
  /** The range band on a ±4 min scale, 0-1. */
  bandFrom: number;
  bandTo: number;
  /** "±30 s", "±1 min". */
  rangeText: string;
}

export interface OverlayBanner {
  id: number;
  message: string;
  stopName: string | null;
}

export interface OverlayState {
  state: DataState;
  /** Seconds since the last vehicle report, rounded to 5 s; null without a report. */
  reportAge: number | null;
  nextStop: StopRef | null;
  /** Along the route to the next stop, rounded to 50 m; null when Stale or unknown. */
  nextStopM: number | null;
  stopsRemaining: number | null;
  destination: StopRef | null;
  eta: EtaView | null;
  /** Seconds late (+) or early (-) at the next stop; null when unknown. */
  delay: number | null;
  track: TrackView | null;
  cards: GuideCard[];
  /** Stops the rider can choose as their own, in order. */
  choices: StopRef[];
  banner: OverlayBanner | null;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Rounds for display, so tiny changes do not re-render the overlay. */
const round = (x: number, step: number) => Math.round(x / step) * step;

/** The track bar: a 3 km window of the route with the vehicle at 35 %. */
export function trackView(track: TripProgress["track"]): TrackView | null {
  if (track.s === null) return null;
  const start = track.s - TRACK_VEHICLE_AT * TRACK_WINDOW_M;
  const at = (s: number) => (s - start) / TRACK_WINDOW_M;
  let ghost: number | null = null;
  let ghostOff: TrackView["ghostOff"] = null;
  if (track.sGhost !== null) {
    const g = at(track.sGhost);
    if (g < 0) ghostOff = "behind";
    else if (g > 1) ghostOff = "ahead";
    else ghost = round(g, 0.002);
  }
  return {
    vehicle: TRACK_VEHICLE_AT,
    ghost,
    ghostOff,
    ticks: track.stops.map(at).filter((x) => x >= 0 && x <= 1).map((x) => round(x, 0.002)),
    from: round(clamp01(at(0)), 0.002),
    to: round(clamp01(at(track.length)), 0.002),
  };
}

/** "±30 s", "±1 min", "±2 min": half the range, said plainly. */
export function rangeText(halfWidthS: number): string {
  if (halfWidthS < 60) return `±${Math.round(halfWidthS / 5) * 5} s`;
  return `±${Math.round(halfWidthS / 30) / 2} min`.replace(".5", "½");
}

export function etaView(arrival: Arrival | null): EtaView | null {
  if (!arrival) return null;
  const scale = (t: number) => clamp01((t - arrival.at + ETA_SCALE_S) / (2 * ETA_SCALE_S));
  return {
    stopName: arrival.stop.name,
    at: arrival.at,
    earliest: arrival.earliest,
    latest: arrival.latest,
    bandFrom: round(scale(arrival.earliest), 0.005),
    bandTo: round(scale(arrival.latest), 0.005),
    rangeText: rangeText((arrival.latest - arrival.earliest) / 2),
  };
}

/** "+2 min", "1 min early", "on time": how the track bar's caption reads. */
export function delayText(delay: number | null): string | null {
  if (delay === null) return null;
  if (Math.abs(delay) < ON_TIME_S) return "On time";
  const minutes = Math.max(1, Math.round(Math.abs(delay) / 60));
  return delay > 0 ? `+${minutes} min late` : `${minutes} min early`;
}

/**
 * A stop's name in two parts, so a long one fits on a phone: "Mater Hill station, platform 1"
 * is "Mater Hill station" and "platform 1", "Milton Rd at Croydon Street, stop 9" ends in its
 * stop number, and "Riverside ferry terminal" is "Riverside" (every ferry stop is a terminal).
 */
export function stopNameParts(name: string): { name: string; detail: string | null } {
  const comma = name.lastIndexOf(", ");
  const place = comma > 0 ? name.slice(0, comma) : name;
  const short = place.replace(/ ferry terminal$/i, "");
  return { name: short, detail: comma > 0 ? name.slice(comma + 2) : null };
}

/** "450 m", "1.2 km": the distance to the next stop. */
export function distanceText(metres: number): string {
  if (metres < 50) return "under 50 m";
  return metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`;
}

function nextStopM({ state, nextStopS, track }: TripProgress): number | null {
  // Stale: the vehicle is drawn where it was last placed, so how far it still has to go is not known.
  if (state === "stale" || nextStopS === null || track.s === null) return null;
  return round(Math.max(0, nextStopS - track.s), 50);
}

export interface StopMark {
  /** Distance along the route, metres. */
  s: number;
  name: string | null;
  kind: "passed" | "next" | "ahead";
}

/** The stops as the map marks them: those behind the vehicle, the next one, and those ahead. */
export function stopMarks(
  placed: readonly Pick<StopOnShape, "seq" | "s" | "name">[],
  { nextStop, stopsRemaining }: Pick<OverlayState, "nextStop" | "stopsRemaining">,
): StopMark[] {
  const next = nextStop?.seq ?? null;
  const arrived = nextStop === null && stopsRemaining === 0;
  return placed.map(({ seq, s, name }) => ({
    s,
    name,
    kind: arrived || (next !== null && seq < next) ? "passed" : seq === next ? "next" : "ahead",
  }));
}

export interface OverlayInput {
  progress: TripProgress;
  reportAge: number | null;
  cards: GuideCard[];
  choices: StopRef[];
  banner: OverlayBanner | null;
}

export function overlayState({ progress, reportAge, cards, choices, banner }: OverlayInput): OverlayState {
  return {
    state: progress.state,
    reportAge: reportAge === null ? null : round(reportAge, 5),
    nextStop: progress.nextStop,
    nextStopM: nextStopM(progress),
    stopsRemaining: progress.stopsRemaining,
    destination: progress.destination,
    eta: etaView(progress.arrival),
    delay: progress.delay === null ? null : round(progress.delay, 10),
    track: trackView(progress.track),
    cards,
    choices,
    banner,
  };
}

/** Whether two overlay states would draw the same (they are small, so compare as JSON). */
export function sameOverlay(a: OverlayState | null, b: OverlayState | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The key a stop is chosen by in a list: its sequence when known, else its ID. */
export function stopKey(stop: StopRef): string {
  return stop.seq !== null ? `seq:${stop.seq}` : `id:${stop.stopId}`;
}

/**
 * The overlay for one ride: trip progress, the rider's stop and its banners, worked out
 * from the newest snapshot and the estimate. The session calls `update` a few times a
 * second; everything here is plain data, so it is tested on the recorded rides.
 */
export class OverlayModel {
  private readonly tracker: TripProgressTracker;
  /** The last snapshot that listed stops ahead: kept through a gap in the trip updates. */
  private lastWithStops: TripSnapshot | null = null;
  private banner: (OverlayBanner & { until: number }) | null = null;
  private bannerId = 0;

  constructor(estimator: Estimator) {
    this.tracker = new TripProgressTracker(estimator);
  }

  /** Every snapshot, in order. */
  ingest(snapshot: TripSnapshot): void {
    if (snapshot.stops.length > 0) this.lastWithStops = snapshot;
  }

  /** The rider's stop (or none): its alerts can fire again, and any banner goes. */
  setDestination(stop: StopRef | null): void {
    this.tracker.setDestination(stop);
    this.banner = null;
  }

  dismissBanner(): void {
    this.banner = null;
  }

  /**
   * @param latest the source's newest snapshot
   * @param shownS the vehicle as the scene shows it (smoothed), for the track bar's solid dot
   * @param now the feed clock, Unix seconds
   * @param wallMs the rider's clock in milliseconds, for how long a banner stays
   */
  update(
    latest: TripSnapshot | null,
    estimate: Estimate,
    shownS: number | null,
    cards: GuideCard[],
    now: number,
    wallMs: number,
  ): OverlayState {
    // When the trip drops out of the feed (a real 265 s gap in citycat-2), the stops and
    // predictions last seen stay on screen; the state turns Estimated and the ETA range
    // widens from the age of the last report, so nothing pretends to be fresh.
    const snapshot = latest && latest.stops.length > 0 ? latest : (this.lastWithStops ?? latest);
    const { progress, events } = this.tracker.update(snapshot, estimate, now);
    const event = events.at(-1);
    if (event) {
      this.banner = { id: ++this.bannerId, message: event.message, stopName: event.destination.name, until: wallMs + BANNER_MS };
    } else if (this.banner && wallMs >= this.banner.until) {
      this.banner = null;
    }
    const choices: StopRef[] = (snapshot?.stops ?? []).map((st) => ({ seq: st.seq, stopId: st.stopId, name: st.name }));
    const destination = progress.destination;
    if (destination && !choices.some((c) => stopKey(c) === stopKey(destination))) choices.unshift(destination);
    return overlayState({
      progress: shownS === null ? progress : { ...progress, track: { ...progress.track, s: shownS } },
      reportAge: estimate.reportAge,
      cards,
      choices,
      banner: this.banner ? { id: this.banner.id, message: this.banner.message, stopName: this.banner.stopName } : null,
    });
  }
}
