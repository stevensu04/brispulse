// The Ride overlay (design plan §4.2 "UI overlay", §1.5, §4.7): the data-state label, the
// window-side card, the destination banner, and a bottom sheet with the next stop, the
// arrival time with its range bar, the on-time track bar and the rider's stop.
//
// Everything must read in a compressed phone video with the sound off (§4.4), so the
// state is a large word with an icon, never colour or a thin line alone.
//
// On a phone the sheet starts folded (next stop, arrival and its range, early or late) so
// the vehicle has room above it; the on-time track and the stop picker open on a tap.

import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  Bell,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Hourglass,
  Radio,
  X,
} from "lucide-react";
import { type ChangeEvent, useEffect, useId, useRef, useState } from "react";
import type { DataState } from "../ride/estimator";
import type { GuideCard } from "../ride/landmarks";
import { delayText, distanceText, type OverlayState, stopKey, stopNameParts, type TrackView } from "../ride/overlay";
import type { StopRef } from "../ride/tripProgress";
import { formatClock, formatDuration } from "../lib/format";

const STATE_WORD: Record<DataState, string> = { live: "LIVE", estimated: "ESTIMATED", stale: "STALE" };
const STATE_ICON = { live: Radio, estimated: Hourglass, stale: CircleAlert };

const clockOf = (unix: number, withSeconds = false) => formatClock(new Date(unix * 1000).toISOString(), withSeconds);

function stateCaption(state: DataState, reportAge: number | null): string {
  if (state === "stale") return "No update for 10 min or more. Check outside.";
  if (reportAge === null) return state === "live" ? "Live" : "No vehicle report: from predictions";
  const age = formatDuration(reportAge);
  return state === "live" ? `Report ${age} ago` : `No report for ${age}: position estimated`;
}

/** LIVE / ESTIMATED / STALE, large, with an icon (§4.4). */
export function StateLabel({ state, reportAge }: { state: DataState; reportAge: number | null }) {
  const Icon = STATE_ICON[state];
  return (
    <div className="ride-state" data-state={state} role="status" aria-live="polite">
      <span className="ride-state-word">
        <Icon size={20} strokeWidth={2.6} aria-hidden="true" />
        {STATE_WORD[state]}
      </span>
      <span className="ride-state-caption">{stateCaption(state, reportAge)}</span>
    </div>
  );
}

const CARD_ICON = { left: ArrowLeft, right: ArrowRight, ahead: ArrowUp, overhead: ArrowUpToLine };

/** "Wheel of Brisbane · on your right", on the side of the screen the landmark is on. */
export function GuideCards({ cards }: { cards: GuideCard[] }) {
  if (cards.length === 0) return null;
  return (
    <div className="ride-cards" aria-live="polite">
      {cards.map((card) => {
        const Icon = CARD_ICON[card.position];
        return (
          <div key={card.landmarkId} className="ride-card" data-position={card.position}>
            <Icon className="ride-card-arrow" size={26} strokeWidth={2.6} aria-hidden="true" />
            <div>
              <strong>{card.label}</strong>
              <span>{card.description}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The on-time track bar (§1.5): solid dot = the vehicle, hollow dot = where it would be on time. */
export function TrackBar({ track, delay }: { track: TrackView; delay: number | null }) {
  const text = delayText(delay);
  const late = delay !== null && delay >= 30;
  const early = delay !== null && delay <= -30;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  return (
    <div className="ride-track">
      <div className="ride-track-head">
        <span className="ride-label">On-time track</span>
        {text ? (
          <strong className="ride-delay" data-band={late ? "late" : early ? "early" : "within"}>
            {text}
          </strong>
        ) : null}
      </div>
      <div className="ride-track-bar" aria-hidden="true">
        <span className="ride-track-line" style={{ left: pct(track.from), right: pct(1 - track.to) }} />
        {track.ticks.map((t) => (
          <span key={t} className="ride-track-tick" style={{ left: pct(t) }} />
        ))}
        {track.ghost !== null ? <span className="ride-track-ghost" style={{ left: pct(track.ghost) }} /> : null}
        {track.ghostOff ? <span className="ride-track-off" data-side={track.ghostOff} /> : null}
        <span className="ride-track-vehicle" style={{ left: pct(track.vehicle) }} />
      </div>
      <p className="ride-track-legend">
        <span className="legend-solid" aria-hidden="true" /> this vehicle
        <span className="legend-hollow" aria-hidden="true" /> on time
      </p>
    </div>
  );
}

function DestinationPicker({
  choices,
  destination,
  onChange,
}: {
  choices: StopRef[];
  destination: StopRef | null;
  onChange: (stop: StopRef | null) => void;
}) {
  const id = useId();
  if (choices.length === 0) return null;
  const select = (event: ChangeEvent<HTMLSelectElement>) => {
    const stop = choices.find((c) => stopKey(c) === event.target.value) ?? null;
    onChange(stop);
  };
  return (
    <div className="ride-destination">
      <label htmlFor={id}>Your stop</label>
      <select id={id} value={destination ? stopKey(destination) : ""} onChange={select}>
        <option value="">None</option>
        {choices.map((stop) => (
          <option key={stopKey(stop)} value={stopKey(stop)}>
            {stop.name ?? stop.stopId}
          </option>
        ))}
      </select>
      {destination ? <span className="ride-hint">Alerts show only while this page is open.</span> : null}
    </div>
  );
}

export function RideOverlay({
  overlay,
  onDestination,
  onDismissBanner,
  onSheetHeight,
}: {
  overlay: OverlayState;
  onDestination: (stop: StopRef | null) => void;
  onDismissBanner: () => void;
  /** The space the sheet takes at the bottom of the map, so the camera keeps the vehicle clear of it. */
  onSheetHeight?: (px: number) => void;
}) {
  const { eta, track, destination } = overlay;
  const sheet = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const moreId = useId();
  const delay = delayText(overlay.delay);
  useEffect(() => {
    const element = sheet.current;
    const parent = element?.offsetParent;
    if (!element || !onSheetHeight || !(parent instanceof HTMLElement)) return;
    const measure = () => onSheetHeight(parent.clientHeight - element.offsetTop);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [onSheetHeight]);
  const remaining = overlay.stopsRemaining;
  const next = overlay.nextStop?.name ? stopNameParts(overlay.nextStop.name) : null;
  return (
    <>
      {overlay.banner ? (
        <div key={overlay.banner.id} className="ride-banner" role="alert">
          <Bell size={24} strokeWidth={2.6} aria-hidden="true" />
          <div>
            <strong>{overlay.banner.message}</strong>
            {overlay.banner.stopName ? <span>{overlay.banner.stopName}</span> : null}
          </div>
          <button type="button" className="ride-banner-close" onClick={onDismissBanner} aria-label="Close the alert">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <section ref={sheet} className="ride-sheet map-panel" aria-label="Trip progress" data-open={open}>
        <div className="ride-next">
          <div>
            <span className="ride-label">
              Next stop
              {overlay.nextStopM !== null ? <span className="ride-next-distance"> · {distanceText(overlay.nextStopM)}</span> : null}
              {next?.detail ? <span className="ride-next-detail"> · {next.detail}</span> : null}
            </span>
            <strong className="ride-next-name">{next?.name ?? (remaining === 0 ? "Arrived" : "–")}</strong>
          </div>
          {remaining !== null ? (
            <span className="ride-remaining">
              <strong>{remaining}</strong> {remaining === 1 ? "stop" : "stops"}
              {destination ? " to yours" : " left"}
            </span>
          ) : null}
          {/* Phone only (CSS): fold or open the rest of the sheet. */}
          <button
            type="button"
            className="ride-sheet-toggle"
            aria-expanded={open}
            aria-controls={moreId}
            aria-label={open ? "Show less" : "Show the on-time track and your stop"}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <ChevronDown size={22} aria-hidden="true" /> : <ChevronUp size={22} aria-hidden="true" />}
          </button>
        </div>
        {eta ? (
          <div className="ride-eta">
            <div className="ride-eta-head">
              <span className="ride-label">
                {destination && eta.stopName ? `Arrives at ${stopNameParts(eta.stopName).name}` : "Arrives"}
                {/* Folded on a phone, the track bar's early / late text moves up here. */}
                {delay ? (
                  <span
                    className="ride-eta-delay"
                    data-band={overlay.delay! >= 30 ? "late" : overlay.delay! <= -30 ? "early" : "within"}
                  >
                    {" · "}
                    {delay}
                  </span>
                ) : null}
              </span>
              <strong>
                {clockOf(eta.at)} <span className="ride-eta-range">{eta.rangeText}</span>
              </strong>
            </div>
            <div
              className="ride-eta-bar"
              role="img"
              aria-label={`Between ${clockOf(eta.earliest, true)} and ${clockOf(eta.latest, true)}`}
            >
              <span className="ride-eta-band" style={{ left: `${eta.bandFrom * 100}%`, right: `${(1 - eta.bandTo) * 100}%` }} />
              <span className="ride-eta-mid" />
            </div>
          </div>
        ) : null}
        <div id={moreId} className="ride-sheet-more">
          {track ? <TrackBar track={track} delay={overlay.delay} /> : null}
          <DestinationPicker choices={overlay.choices} destination={destination} onChange={onDestination} />
        </div>
      </section>
    </>
  );
}
