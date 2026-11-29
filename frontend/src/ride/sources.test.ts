// @vitest-environment node
// The two data sources behind one interface (§4.2): live polling and replay.
import { describe, expect, it } from "vitest";
import { ApiError, type Envelope, type TripDetail } from "../api/client";
import { Estimator } from "./estimator";
import { LiveTripSource } from "./liveSource";
import { ReplayTripSource } from "./replaySource";
import type { SourceEvent, TripDataSource } from "./source";
import { FakeScheduler } from "./test/fakeScheduler";
import { shapeOf } from "./test/measure";
import { loadReplay } from "./test/recordings";
import { tripEnvelope } from "./test/trip";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const SERVER_START = Date.parse("2026-11-29T16:50:15+10:00");

/** A fetch whose answers are scripted call by call. */
function scripted(answers: (Envelope<TripDetail> | Error)[]) {
  const calls: string[] = [];
  const signals: AbortSignal[] = [];
  const fetchTrip = (path: string, signal: AbortSignal) => {
    calls.push(path);
    signals.push(signal);
    const next = answers.shift() ?? tripEnvelope();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { fetchTrip, calls, signals };
}

function record(source: TripDataSource) {
  const events: SourceEvent[] = [];
  source.subscribe((e) => events.push(e));
  return events;
}

describe("LiveTripSource", () => {
  it("polls the trip endpoint at once, then every 15 s", async () => {
    const scheduler = new FakeScheduler(SERVER_START);
    const api = scripted([]);
    const source = new LiveTripSource("39405762-BCC 26_27-44484", { fetchTrip: api.fetchTrip, scheduler });
    const events = record(source);
    source.start();
    await flush();
    expect(api.calls).toEqual(["/trips/39405762-BCC%2026_27-44484"]);
    expect(source.status().phase).toBe("ok");
    expect(events.filter((e) => e.type === "snapshot")).toHaveLength(1);
    expect(scheduler.nextDelay).toBe(15_000);
    scheduler.advance(15_000);
    await flush();
    expect(api.calls).toHaveLength(2);
    source.stop();
  });

  it("backs off while the server wakes: 2, 4, 8, then 15 s, and recovers", async () => {
    const scheduler = new FakeScheduler(SERVER_START);
    const waking = () => new ApiError(503, "schedule_not_loaded", "Loading");
    const api = scripted([waking(), waking(), waking(), waking(), waking(), tripEnvelope()]);
    const source = new LiveTripSource("T", { fetchTrip: api.fetchTrip, scheduler });
    source.start();
    const delays: (number | null)[] = [];
    for (let i = 0; i < 5; i++) {
      await flush();
      expect(source.status().phase).toBe("waking");
      delays.push(scheduler.nextDelay);
      scheduler.advance(scheduler.nextDelay ?? 0);
    }
    await flush();
    expect(delays).toEqual([2_000, 4_000, 8_000, 15_000, 15_000]);
    expect(source.status().phase).toBe("ok");
    expect(source.latest()).not.toBeNull();
    source.stop();
  });

  it("keeps the last good snapshot through errors, and says what went wrong", async () => {
    const scheduler = new FakeScheduler(SERVER_START);
    const api = scripted([tripEnvelope(), new ApiError(500, "http_error", "The server answered 500."), new ApiError(404, "not_found", "No trip")]);
    const source = new LiveTripSource("T", { fetchTrip: api.fetchTrip, scheduler });
    source.start();
    await flush();
    const good = source.latest();
    expect(good).not.toBeNull();
    scheduler.advance(15_000);
    await flush();
    expect(source.status()).toMatchObject({ phase: "error", message: "The server answered 500.", lastGoodAt: good?.receivedAt });
    expect(source.latest()).toBe(good);
    scheduler.advance(15_000);
    await flush();
    expect(source.status().phase).toBe("unavailable");
    expect(source.latest()).toBe(good);
    expect(scheduler.nextDelay).toBe(15_000); // still asking
    source.stop();
  });

  it("an answer with no data does not replace the last good snapshot", async () => {
    const scheduler = new FakeScheduler(SERVER_START);
    const api = scripted([tripEnvelope(), tripEnvelope(null)]);
    const source = new LiveTripSource("T", { fetchTrip: api.fetchTrip, scheduler });
    source.start();
    await flush();
    const good = source.latest();
    scheduler.advance(15_000);
    await flush();
    expect(source.status().phase).toBe("unavailable");
    expect(source.latest()).toBe(good);
    source.stop();
  });

  it("never presents a stored snapshot as live: two minutes without an answer reads Estimated", async () => {
    const scheduler = new FakeScheduler(SERVER_START);
    const offline = () => new ApiError(0, "network", "The server could not be reached.");
    const shape = shapeOf(loadReplay("citycat-1.json"));
    const onRoute = shape.pointAt(5000);
    const first = tripEnvelope({
      vehicle: { vehicle_id: "V1", ...onRoute, reported_at: "2026-11-29T16:49:50+10:00", fresh: true },
    });
    const api = scripted([first, ...Array.from({ length: 30 }, offline)]);
    const source = new LiveTripSource("T", { fetchTrip: api.fetchTrip, scheduler });
    source.start();
    await flush();
    const snap = source.latest();
    if (!snap?.vehicle) throw new Error("expected a vehicle");
    const est = new Estimator(shape, "ferry");
    est.ingest(snap);
    expect(est.state(source.now())).toBe("live");
    for (let elapsed = 0; elapsed < 120_000; elapsed += scheduler.nextDelay ?? 15_000) {
      scheduler.advance(scheduler.nextDelay ?? 15_000);
      await flush();
    }
    expect(source.latest()).toBe(snap);
    expect(source.now() - snap.vehicle.reportedAt).toBeGreaterThan(90);
    expect(est.state(source.now())).toBe("estimated");
    source.stop();
  });

  it("corrects the browser clock to the server's, ignoring cached (older) answers", async () => {
    // The browser clock runs 40 s slow.
    const scheduler = new FakeScheduler(SERVER_START - 40_000);
    const api = scripted([
      tripEnvelope({}, "2026-11-29T16:50:15+10:00"),
      // A cached answer generated 10 s before it is read.
      tripEnvelope({}, "2026-11-29T16:50:20+10:00"),
    ]);
    const source = new LiveTripSource("T", { fetchTrip: api.fetchTrip, scheduler });
    source.start();
    await flush();
    expect(source.now()).toBeCloseTo(SERVER_START / 1000, 3);
    scheduler.advance(15_000);
    await flush();
    expect(source.now()).toBeCloseTo(SERVER_START / 1000 + 15, 3);
    // Snapshots carry the corrected time.
    expect(source.latest()?.receivedAt).toBeCloseTo(SERVER_START / 1000 + 15, 3);
    source.stop();
  });

  it("stops: aborts the request in flight and polls no more", async () => {
    const scheduler = new FakeScheduler(SERVER_START);
    let signal: AbortSignal | undefined;
    const source = new LiveTripSource("T", {
      scheduler,
      fetchTrip: (_path, s) => {
        signal = s;
        return new Promise(() => {});
      },
    });
    source.start();
    source.stop();
    expect(signal?.aborted).toBe(true);
    expect(scheduler.pending).toBe(0);
  });
});

describe("ReplayTripSource", () => {
  const rec = loadReplay("citycat-1.json");

  it("shows the recording's label, and plays nothing before it starts", () => {
    const source = new ReplayTripSource(rec, { scheduler: new FakeScheduler() });
    expect(source.kind).toBe("replay");
    expect(source.label).toBe("REPLAY · recorded 2026-11-29");
    expect(source.latest()).toBeNull();
    expect(source.now()).toBe(rec.samples[0]?.t);
  });

  it("plays at 1× and 4× on a virtual clock", () => {
    const counts: number[] = [];
    for (const speed of [1, 4] as const) {
      const scheduler = new FakeScheduler();
      const source = new ReplayTripSource(rec, { scheduler, speed });
      const events = record(source);
      source.start();
      scheduler.advance(60_000);
      expect(source.now() - (rec.samples[0]?.t ?? 0)).toBeCloseTo(60 * speed, 0);
      counts.push(events.filter((e) => e.type === "snapshot").length);
      source.stop();
    }
    // The recorder polled every 15 s: about 5 polls in a minute at 1×, 17 at 4×.
    expect(counts[0]).toBeGreaterThanOrEqual(4);
    expect(counts[0]).toBeLessThanOrEqual(6);
    expect(counts[1]).toBeGreaterThanOrEqual(15);
    expect(counts[1]).toBeLessThanOrEqual(18);
  });

  it("changes speed without a jump in virtual time", () => {
    const scheduler = new FakeScheduler();
    const source = new ReplayTripSource(rec, { scheduler, speed: 1 });
    source.start();
    scheduler.advance(10_000);
    const before = source.now();
    source.setSpeed(4);
    expect(source.now()).toBeCloseTo(before, 6);
    scheduler.advance(10_000);
    expect(source.now()).toBeCloseTo(before + 40, 6);
    source.stop();
  });

  it("delivers every poll in order and then ends", () => {
    const scheduler = new FakeScheduler();
    const source = new ReplayTripSource(rec, { scheduler, speed: 4 });
    const events = record(source);
    source.start();
    scheduler.runAll();
    const snaps = events.flatMap((e) => (e.type === "snapshot" ? [e.snapshot] : []));
    expect(snaps).toHaveLength(rec.samples.length);
    expect(snaps.every((s, i) => i === 0 || s.receivedAt >= (snaps[i - 1]?.receivedAt ?? 0))).toBe(true);
    expect(source.status().phase).toBe("ended");
  });

  it("starting later delivers the earlier polls at once, in order", () => {
    const scheduler = new FakeScheduler();
    const start = (rec.samples[0]?.t ?? 0) + 300;
    const source = new ReplayTripSource(rec, { scheduler, startAt: start });
    const events = record(source);
    source.start();
    const snaps = events.flatMap((e) => (e.type === "snapshot" ? [e.snapshot] : []));
    expect(snaps.length).toBeGreaterThanOrEqual(19);
    expect(snaps.every((s) => s.receivedAt <= start)).toBe(true);
    expect(source.latest()).toBe(snaps.at(-1));
    source.stop();
  });

  it("marks the recorder's own pauses, which are not feed gaps", () => {
    const source = new ReplayTripSource(rec, { scheduler: new FakeScheduler() });
    expect(source.pauses.length).toBeGreaterThan(0);
    for (const [a, b] of source.pauses) expect(b - a).toBeGreaterThan(60);
  });
});
