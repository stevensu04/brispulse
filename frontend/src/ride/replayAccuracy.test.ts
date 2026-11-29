// @vitest-environment node
// The M6 gate (design plan §1.6, §6 M6.2): the estimator replayed over spike S2's
// recordings, through the replay data source.
import { describe, expect, it } from "vitest";
import { recordingMode } from "./recording";
import { measure, summary } from "./test/measure";
import { loadAllRecordings } from "./test/recordings";

const recordings = loadAllRecordings();
const results = recordings.map(({ name, rec }) => ({ name, mode: recordingMode(rec), ...measure(rec) }));
const pooled = (mode: "ferry" | "bus") => results.filter((r) => r.mode === mode).flatMap((r) => r.errors);

describe("estimator replay over S2's recordings (§1.6 measure)", () => {
  it("covers all thirteen recordings: six CityCats and seven buses", () => {
    expect(results.filter((r) => r.mode === "ferry")).toHaveLength(6);
    expect(results.filter((r) => r.mode === "bus")).toHaveLength(7);
  });

  it("meets the CityCat gate: median ≤ 40 m and p90 ≤ 120 m", () => {
    const citycat = summary(pooled("ferry"));
    console.info("CityCat position error (m)", citycat);
    for (const r of results) console.info(r.name, summary(r.errors), `off route ${r.offRoute}`, `paused ${r.skippedForPause}`);
    expect(citycat.n).toBeGreaterThan(500);
    expect(citycat.median).toBeLessThanOrEqual(40);
    expect(citycat.p90).toBeLessThanOrEqual(120);
  });

  it("records the bus numbers (target median ≤ 60 m, p90 ≤ 180 m: recorded, not a gate)", () => {
    const bus = summary(pooled("bus"));
    console.info("Bus position error (m)", bus);
    expect(bus.n).toBeGreaterThan(600);
    // Not the gate: a guard against a regression far beyond anything S2 measured.
    expect(bus.median).toBeLessThan(120);
    expect(bus.p90).toBeLessThan(360);
  });
});
