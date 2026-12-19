// The recorded rides the Replay page offers (design plan §4.8), and how its address is
// read: `replay.html?trip=citycat-1`, optionally `&speed=4` and `&from=<minutes>`.

import type { ReplaySpec } from "../ride/scene/config";
import { replayFile } from "../ride/scene/config";

export interface ReplayChoice {
  name: string;
  title: string;
  /** What it shows, in one line. */
  summary: string;
  /** Minutes into the recording where the page starts, just before the action. */
  startMinutes: number;
}

/** Both recorded by spike S2 on 2026-11-29 (see replays/README.md). */
export const REPLAYS: readonly ReplayChoice[] = [
  {
    name: "citycat-1",
    title: "Ride 1",
    summary: "Downstream past the Wheel of Brisbane and under Story Bridge",
    // Just after leaving North Quay (docked among CBD towers, which hide it from the
    // follow camera, until about 15.9 min), crossing to South Bank as the Wheel card comes up.
    startMinutes: 16,
  },
  {
    name: "citycat-2",
    title: "Ride 2",
    summary: "A real 265-second gap in TransLink's feed: LIVE turns ESTIMATED",
    // The gap begins 43.6 minutes in; ESTIMATED shows about 1.5 minutes later.
    startMinutes: 42.5,
  },
];

/** The ride to play from the page's address; an unknown or missing `trip` plays Ride 1. */
export function replayFromSearch(search: string): { choice: ReplayChoice; spec: ReplaySpec } {
  const p = new URLSearchParams(search);
  const choice = REPLAYS.find((r) => r.name === p.get("trip")) ?? (REPLAYS[0] as ReplayChoice);
  const from = Number(p.get("from"));
  return {
    choice,
    spec: {
      url: replayFile(choice.name),
      name: choice.name,
      speed: p.get("speed") === "4" ? 4 : 1,
      fromMinutes: p.has("from") && Number.isFinite(from) && from >= 0 ? from : choice.startMinutes,
    },
  };
}
