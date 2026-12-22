// The Ride view (design plan §1.3, §4): a 3D third-person camera following one vehicle.
// Loaded only when a ride is opened, so three.js never reaches the rest of the app.
// M6.3 draws the scene; M6.4 adds the overlay (data-state label, ETA range, track bar,
// window-side cards, destination banners) from `RideOverlay`.

import { ArrowLeft, ChevronDown, ChevronUp, SunMedium } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LiveTripSource } from "../ride/liveSource";
import { parseRecording, recordingMode } from "../ride/recording";
import { ReplayTripSource } from "../ride/replaySource";
import { devReplay, type ReplaySpec, rideFlags } from "../ride/scene/config";
import { type FrameStats, RideSession, type RideState } from "../ride/scene/rideSession";
import { href } from "../lib/router";
import type { Theme } from "../lib/theme";
import { GuideCards, RideOverlay, StateLabel } from "./RideOverlay";

const TIER_NOTE: Record<string, string> = {
  slow: "2D view: this device could not keep the 3D view smooth.",
  three: "2D view: the 3D layer could not start on this device.",
  tiles: "2D view: the map tiles are unavailable, so only the route is drawn.",
  forced: "2D view (chosen for testing).",
};

const SOURCE_NOTE: Record<string, string> = {
  loading: "Finding the vehicle…",
  waking: "The live service is waking up…",
};

const NO_STATE: RideState = {
  source: { phase: "loading", message: null, lastGoodAt: null },
  title: null,
  shape: "pending",
  tier: "high",
  tierReason: null,
  fatal: null,
  replayLabel: null,
  overlay: null,
  screen: null,
  replaySpeed: null,
};
const noSubscription = () => () => {};

function Hud({ session }: { session: RideSession }) {
  const [stats, setStats] = useState<FrameStats | null>(null);
  useEffect(() => {
    const id = setInterval(() => setStats(session.frameStats()), 500);
    return () => clearInterval(id);
  }, [session]);
  if (!stats) return null;
  const scene = stats.scene;
  return (
    // On a phone the first two lines run together as one (the break collapses to a space)
    // and the per-model lines are hidden, so the readout fits the strip under the sheet.
    <pre className="ride-hud" aria-hidden="true">
      {`${stats.fps.toFixed(0)} fps  ${stats.frameMs.toFixed(1)} ms`}
      <span className="ride-hud-break">{"\n"}</span>
      {`3D ${scene?.drawCalls ?? 0} draws  ${scene?.triangles ?? 0} tris  ${scene?.tier ?? ""}`}
      <span className="ride-hud-more">
        {"\n"}
        {scene?.models.map((m) => `${m.id}: ${m.triangles} tris, ${m.sourceMeshes}→${m.drawCalls} draw${m.placeholder ? " (box)" : ""}`).join("\n")}
        {scene && Object.keys(scene.warmUps).length > 0
          ? `\nwarm-up ms ${Object.entries(scene.warmUps)
              .map(([id, ms]) => `${id} ${ms}`)
              .join(", ")}`
          : ""}
      </span>
    </pre>
  );
}

export interface RideViewProps {
  tripId: string | null;
  /** A recorded ride to play instead of a live trip: the Replay page's, or `?replay=` in development. */
  replay?: ReplaySpec | null;
  /** "replay": the Replay page on GitHub Pages, with no main app to go back to. */
  page?: "app" | "replay";
  /** The app's theme; the Replay page has only the light one. */
  theme?: Theme;
}

export function RideView({ tripId, replay = devReplay(), page = "app", theme = "light" }: RideViewProps) {
  const layout = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<RideSession | null>(null);
  // For a ride that starts later; the ride under way is told by the effect below.
  const themeNow = useRef(theme);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Phone only (CSS): the title panel folds to its name and the REPLAY label, since the
  // speed switch and "Keep screen on" are set once at most during a ride.
  const [titleOpen, setTitleOpen] = useState(true);
  const flags = rideFlags();
  // The effect starts again only when what to play changes, so it depends on plain values.
  const replayUrl = replay?.url ?? null;
  const replayName = replay?.name ?? "";
  const startSpeed = replay?.speed ?? 1;
  const fromMinutes = replay?.fromMinutes ?? 0;

  useEffect(() => {
    themeNow.current = theme;
    session?.setTheme(theme);
  }, [session, theme]);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let current: RideSession | null = null;
    let cancelled = false;
    const { tier } = rideFlags();
    const begin = (make: () => RideSession) => {
      if (cancelled) return;
      current = make();
      current.start();
      setSession(current);
    };
    if (replayUrl) {
      fetch(replayUrl)
        .then((response) => {
          if (!response.ok) throw new Error(`${replayUrl}: HTTP ${response.status}`);
          return response.json();
        })
        .then((json: unknown) => {
          const recording = parseRecording(json);
          const first = recording.samples[0]?.t ?? 0;
          const source = new ReplayTripSource(recording, { speed: startSpeed, startAt: first + fromMinutes * 60 });
          begin(
            () =>
              new RideSession({
                container: element,
                source,
                shape: recording.shape.map(([lat, lon]) => ({ lat, lon })),
                mode: recordingMode(recording),
                replayLabel: source.label,
                theme: themeNow.current,
                forceTier: tier,
              }),
          );
        })
        .catch((error: unknown) => {
          console.error("replay could not be loaded:", error);
          if (!cancelled) setLoadError(`The replay “${replayName}” could not be loaded.`);
        });
    } else if (tripId) {
      begin(() => new RideSession({ container: element, source: new LiveTripSource(tripId), theme: themeNow.current, forceTier: tier }));
    }
    return () => {
      cancelled = true;
      current?.stop();
      setSession(null);
    };
  }, [tripId, replayUrl, replayName, startSpeed, fromMinutes]);

  // How far down the title and the state label reach (cards excluded: they come and go),
  // so the camera keeps the vehicle below them and a card (§4.7 cards, M6.5).
  useEffect(() => {
    const element = controls.current;
    if (!element || !session) return;
    const measure = () => {
      let bottom = 0;
      for (const child of Array.from(element.children)) {
        if (child.classList.contains("ride-cards")) continue;
        const box = child as HTMLElement;
        bottom = Math.max(bottom, box.offsetTop + box.offsetHeight);
      }
      session.setInsets({ top: element.offsetTop + bottom });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [session]);

  // The map's credits (TransLink's licence line among them) take one to three lines,
  // depending on the width: the sheet sits above them, however many there are.
  useEffect(() => {
    const element = layout.current;
    const credits = element?.querySelector<HTMLElement>(".maplibregl-ctrl-bottom-right");
    if (!element || !credits || !session) return;
    const observer = new ResizeObserver(() => element.style.setProperty("--ride-credits", `${credits.offsetHeight}px`));
    observer.observe(credits);
    return () => observer.disconnect();
  }, [session]);

  const state = useSyncExternalStore(session?.subscribe ?? noSubscription, session?.getState ?? (() => NO_STATE));

  let note: string | null = null;
  if (loadError) note = loadError;
  else if (!tripId && !replay) note = "Choose a vehicle on the map or a trip under Routes, then tap Ride.";
  else if (state.fatal) note = state.fatal;
  else if (state.source.phase === "unavailable" || state.source.phase === "error" || state.source.phase === "ended")
    note = state.source.message;
  else note = SOURCE_NOTE[state.source.phase] ?? null;
  const shapeNote = state.shape !== "pending" && state.shape !== "ok" && state.shape !== "unverified" ? "Route shapes outdated: showing reported positions." : null;
  const tierNote = state.tierReason ? TIER_NOTE[state.tierReason] : null;
  const overlay = state.overlay;
  // "REPLAY · recorded 2026-11-29": on a phone only "REPLAY" is kept, to leave room for the vehicle.
  const [replayWord, ...replayMore] = (state.replayLabel ?? "").split(" · ");

  return (
    <div ref={layout} className="map-layout ride-layout" data-state={overlay?.state}>
      <div ref={container} className="map-canvas" role="region" aria-label="3D view following the vehicle" />
      <div ref={controls} className="map-controls">
        {page === "app" ? (
          <a className="map-panel button ride-back" href={href("map")} aria-label="Leave the ride and go back to the map">
            <ArrowLeft size={18} aria-hidden="true" />
            <span className="ride-back-word">Map</span>
          </a>
        ) : null}
        <div className="map-panel ride-title" aria-live="polite" data-open={titleOpen}>
          <div className="ride-title-head">
            <strong className="ride-title-name">{state.title ?? (tripId || replay ? "Ride" : "Ride mode")}</strong>
            {/* Folded on a phone the REPLAY label moves up beside the name: it is always shown (§4.2). */}
            {state.replayLabel ? (
              <span className="ride-chip ride-chip-folded">
                {replayWord}
                {state.replaySpeed === 4 ? " · 4×" : ""}
              </span>
            ) : null}
            <button
              type="button"
              className="ride-title-toggle"
              aria-expanded={titleOpen}
              aria-label={titleOpen ? "Fold the ride controls" : "Show the ride controls"}
              onClick={() => setTitleOpen((value) => !value)}
            >
              {titleOpen ? <ChevronUp size={20} aria-hidden="true" /> : <ChevronDown size={20} aria-hidden="true" />}
            </button>
          </div>
          {state.replayLabel ? (
            <span className="ride-replay-row">
              {/* Always shown while a replay plays (§4.2), with the speed when sped up. */}
              <span className="ride-chip">
                {replayWord}
                {replayMore.length > 0 ? <span className="ride-chip-more"> · {replayMore.join(" · ")}</span> : null}
                {state.replaySpeed === 4 ? " · 4×" : ""}
              </span>
              {session && state.replaySpeed !== null ? (
                <span className="ride-speed" role="group" aria-label="Playback speed">
                  {([1, 4] as const).map((speed) => (
                    <button
                      key={speed}
                      type="button"
                      aria-pressed={state.replaySpeed === speed}
                      onClick={() => session.setReplaySpeed(speed)}
                    >
                      {speed}×
                    </button>
                  ))}
                </span>
              ) : null}
            </span>
          ) : null}
          {[note, shapeNote, tierNote].filter(Boolean).map((line) => (
            <span key={line} className="small secondary">
              {line}
            </span>
          ))}
          {state.screen === "refused" ? (
            // Safari grants keep-awake only from a tap: any tap asks again (wakeLock.ts), this
            // button just says so.
            <button type="button" className="ride-awake" title="The screen may lock: tap to keep it on">
              <SunMedium size={16} aria-hidden="true" />
              Keep screen on
            </button>
          ) : null}
        </div>
        {overlay ? <StateLabel state={overlay.state} reportAge={overlay.reportAge} /> : null}
        {/* In the same flow, so a card always sits just under the title and the label. */}
        {overlay ? <GuideCards cards={overlay.cards} /> : null}
      </div>
      {session && overlay ? (
        <RideOverlay
          overlay={overlay}
          onDestination={(stop) => session.setDestination(stop)}
          onDismissBanner={() => session.dismissBanner()}
          onSheetHeight={(bottom) => session.setInsets({ bottom })}
        />
      ) : null}
      {session && flags.hud ? <Hud session={session} /> : null}
    </div>
  );
}
