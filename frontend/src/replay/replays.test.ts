// The Replay page's address (design plan §4.8): replay.html?trip=citycat-1[&speed=4][&from=<min>].
import { describe, expect, it } from "vitest";
import { REPLAYS, replayFromSearch } from "./replays";

describe("replayFromSearch", () => {
  it("plays the named ride from just before its action, at 1×", () => {
    const { choice, spec } = replayFromSearch("?trip=citycat-2");
    expect(choice.name).toBe("citycat-2");
    expect(spec).toMatchObject({ name: "citycat-2", speed: 1, fromMinutes: choice.startMinutes });
    expect(spec.url).toMatch(/replays\/citycat-2\.json$/);
  });

  it("takes 4× and a start time from the address", () => {
    expect(replayFromSearch("?trip=citycat-1&speed=4&from=33").spec).toMatchObject({ speed: 4, fromMinutes: 33 });
    expect(replayFromSearch("?trip=citycat-1&from=0").spec.fromMinutes).toBe(0);
  });

  it("plays Ride 1 for a missing or unknown trip, and ignores a bad speed or start", () => {
    for (const search of ["", "?trip=nope", "?trip=../../etc"]) {
      expect(replayFromSearch(search).choice.name).toBe("citycat-1");
    }
    expect(replayFromSearch("?speed=2&from=-5").spec).toMatchObject({ speed: 1, fromMinutes: REPLAYS[0]!.startMinutes });
    expect(replayFromSearch("?from=abc").spec.fromMinutes).toBe(REPLAYS[0]!.startMinutes);
  });

  it("starts each ride before what it is there to show", () => {
    // citycat-1: the Wheel card from about 16.1 min; citycat-2: the feed gap at 43.6 min.
    expect(REPLAYS.find((r) => r.name === "citycat-1")!.startMinutes).toBeLessThanOrEqual(16.1);
    expect(REPLAYS.find((r) => r.name === "citycat-2")!.startMinutes).toBeLessThan(43.6);
  });
});
