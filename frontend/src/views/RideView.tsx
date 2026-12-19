// The Ride view (design plan §1.3, §4): a 3D third-person camera following one vehicle.
// Loaded only when a ride is opened, so three.js never reaches the rest of the app.
// M6.3 draws the scene; M6.4 adds the overlay (data-state label, ETA range, track bar,
// window-side cards, destination banners) from `RideOverlay`.

import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LiveTripSource } from "../ride/liveSource";
import { parseRecording, recordingMode } from "../ride/recording";
import { ReplayTripSource } from "../ride/replaySource";
import { devReplay, rideFlags } from "../ride/scene/config";
import { type FrameStats, RideSession, type RideState } from "../ride/scene/rideSession";
import { href } from "../lib/router";
import { RideOverlay, StateLabel } from "./RideOverlay";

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
    <pre className="ride-hud" aria-hidden="true">
      {`${stats.fps.toFixed(0)} fps  ${stats.frameMs.toFixed(1)} ms\n`}
      {`3D ${scene?.drawCalls ?? 0} draws  ${scene?.triangles ?? 0} tris  ${scene?.tier ?? ""}\n`}
      {scene?.models.map((m) => `${m.id}: ${m.triangles} tris, ${m.sourceMeshes}→${m.drawCalls} draw${m.placeholder ? " (box)" : ""}`).join("\n")}
      {scene && Object.keys(scene.warmUps).length > 0
        ? `\nwarm-up ms ${Object.entries(scene.warmUps)
            .map(([id, ms]) => `${id} ${ms}`)
            .join(", ")}`
        : ""}
    </pre>
  );
}

export function RideView({ tripId }: { tripId: string | null }) {
  const container = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<RideSession | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const flags = rideFlags();
  const replay = devReplay();
  const replayUrl = replay?.url ?? null;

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
    const dev = devReplay();
    if (dev) {
      fetch(dev.url)
        .then((response) => {
          if (!response.ok) throw new Error(`${dev.url}: HTTP ${response.status}`);
          return response.json();
        })
        .then((json: unknown) => {
          const recording = parseRecording(json);
          const first = recording.samples[0]?.t ?? 0;
          const source = new ReplayTripSource(recording, { speed: dev.speed, startAt: first + dev.fromMinutes * 60 });
          begin(
            () =>
              new RideSession({
                container: element,
                source,
                shape: recording.shape.map(([lat, lon]) => ({ lat, lon })),
                mode: recordingMode(recording),
                replayLabel: `${source.label}${dev.speed === 4 ? " · 4×" : ""}`,
                forceTier: tier,
              }),
          );
        })
        .catch((error: unknown) => {
          console.error("replay could not be loaded:", error);
          if (!cancelled) setLoadError(`The replay “${dev.name}” could not be loaded.`);
        });
    } else if (tripId) {
      begin(() => new RideSession({ container: element, source: new LiveTripSource(tripId), forceTier: tier }));
    }
    return () => {
      cancelled = true;
      current?.stop();
      setSession(null);
    };
  }, [tripId, replayUrl]);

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

  return (
    <div className="map-layout ride-layout" data-state={overlay?.state}>
      <div ref={container} className="map-canvas" role="region" aria-label="3D view following the vehicle" />
      <div className="map-controls">
        <a className="map-panel button ride-back" href={href("map")} aria-label="Leave the ride and go back to the map">
          <ArrowLeft size={18} aria-hidden="true" />
          Map
        </a>
        <div className="map-panel ride-title" aria-live="polite">
          <strong>{state.title ?? (tripId || replay ? "Ride" : "Ride mode")}</strong>
          {state.replayLabel ? <span className="ride-chip">{state.replayLabel}</span> : null}
          {[note, shapeNote, tierNote].filter(Boolean).map((line) => (
            <span key={line} className="small secondary">
              {line}
            </span>
          ))}
        </div>
        {overlay ? <StateLabel state={overlay.state} reportAge={overlay.reportAge} /> : null}
      </div>
      {session && overlay ? (
        <RideOverlay
          overlay={overlay}
          onDestination={(stop) => session.setDestination(stop)}
          onDismissBanner={() => session.dismissBanner()}
          onSheetHeight={session.setBottomInset}
        />
      ) : null}
      {session && flags.hud ? <Hud session={session} /> : null}
    </div>
  );
}
