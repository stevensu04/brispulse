// Loads S2's recordings for the tests: the two Replay candidates from the repository's
// `replays/` folder (published by M6.5) and the other eleven, gzipped, from `fixtures/`.

import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { parseRecording, type Recording } from "../recording";

const REPLAYS = new URL("../../../../replays/", import.meta.url);
const FIXTURES = new URL("./fixtures/", import.meta.url);

export interface NamedRecording {
  /** S2's file name, e.g. "F1_39405762". */
  name: string;
  rec: Recording;
}

const decoder = new TextDecoder();

/** The Replay candidates, by the trip number S2 gave them. */
export const REPLAY_FILES: Record<string, string> = {
  F1_39405762: "citycat-1.json",
  F1_39405788: "citycat-2.json",
};

export function loadReplay(file: string): Recording {
  return parseRecording(JSON.parse(decoder.decode(readFileSync(new URL(file, REPLAYS)))));
}

export function loadFixture(name: string): Recording {
  const raw = gunzipSync(readFileSync(new URL(`${name}.json.gz`, FIXTURES)));
  return parseRecording(JSON.parse(decoder.decode(raw)));
}

/** All thirteen S2 recordings, sorted by S2's file name. */
export function loadAllRecordings(): NamedRecording[] {
  const fixtures = readdirSync(FIXTURES)
    .filter((f) => f.endsWith(".json.gz"))
    .map((f) => f.replace(/\.json\.gz$/, ""));
  const all: NamedRecording[] = [
    ...Object.entries(REPLAY_FILES).map(([name, file]) => ({ name, rec: loadReplay(file) })),
    ...fixtures.map((name) => ({ name, rec: loadFixture(name) })),
  ];
  return all.sort((a, b) => (a.name < b.name ? -1 : 1));
}
