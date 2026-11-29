// @vitest-environment node
// Quality tiers (design plan §5.4): drop to 2D once when 5 s average over the 30 fps budget.
import { describe, expect, it } from "vitest";
import { TierMonitor } from "./qualityTier";

/** Feeds frames of `ms` each for `seconds`; returns how many times it said "drop". */
function feed(monitor: TierMonitor, start: number, seconds: number, ms: number): { drops: number; end: number } {
  let t = start;
  let drops = 0;
  while (t < start + seconds * 1000) {
    t += ms;
    if (monitor.sample(t, ms)) drops++;
  }
  return { drops, end: t };
}

describe("TierMonitor", () => {
  it("never drops at 60 fps, or at 31 fps", () => {
    expect(feed(new TierMonitor(), 0, 60, 1000 / 60).drops).toBe(0);
    expect(feed(new TierMonitor(), 0, 60, 1000 / 31).drops).toBe(0);
  });

  it("drops once when frames average slower than 30 fps", () => {
    expect(feed(new TierMonitor(), 0, 60, 50).drops).toBe(1);
  });

  it("waits out the first 10 s, while tiles and models arrive", () => {
    const monitor = new TierMonitor();
    expect(feed(monitor, 0, 9.5, 80).drops).toBe(0);
    expect(feed(monitor, 9500, 10, 80).drops).toBe(1);
  });

  it("does not count a hidden tab's pause as slowness", () => {
    const monitor = new TierMonitor();
    const { end } = feed(monitor, 0, 20, 1000 / 60);
    expect(monitor.sample(end + 30_000, 30_000)).toBe(false);
    expect(feed(monitor, end + 30_000, 20, 1000 / 60).drops).toBe(0);
  });
});
