// Where the Ride view reads its static data, and its development-only switches.
//
// Production reads everything from the project's GitHub Pages site, which the Content
// Security Policy allows (design plan §4.5). In development (`npm run dev`) the landmark
// models and the replays come straight from the repository's `landmarks/` and
// `replays/` folders (served by the dev server, see vite.config.ts), so a model can be
// checked before it is published; `shapes.json` is generated, so it always comes from
// GitHub Pages.

const PAGES = "https://stevensu04.github.io/brispulse/";

export const SHAPES_URL = `${PAGES}shapes.json`;

/** Folder holding `manifest.json` and the `.glb` models; ends with a slash. */
export const LANDMARKS_BASE: string =
  import.meta.env.VITE_LANDMARKS_BASE ?? (import.meta.env.DEV ? "/__repo/landmarks/" : `${PAGES}landmarks/`);

/**
 * Recorded rides: the repository's `replays/` in development; on GitHub Pages, the
 * `replays/` folder next to the Replay page (published by pages.yml).
 */
const REPLAYS_BASE = import.meta.env.DEV ? "/__repo/replays/" : `${import.meta.env.BASE_URL}replays/`;

/** Where a recorded ride's file is, by its name (`citycat-1`). */
export function replayFile(name: string): string {
  return `${REPLAYS_BASE}${name}.json`;
}

function params(): URLSearchParams {
  return new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
}

/** A recorded ride to play (the Replay page's, or the development `?replay=`). */
export interface ReplaySpec {
  url: string;
  name: string;
  speed: 1 | 4;
  /** Minutes into the recording to start from. */
  fromMinutes: number;
}

/**
 * Development only: `?replay=citycat-1` plays `replays/citycat-1.json` in the Ride view,
 * so the scene can be checked without a live ferry; `&speed=4` and `&from=<minutes>`
 * are optional. Always null in a production build (the Replay page is M6.5's).
 */
export function devReplay(): ReplaySpec | null {
  if (!import.meta.env.DEV) return null;
  const p = params();
  const name = p.get("replay");
  if (!name || !/^[a-z0-9-]+$/.test(name)) return null;
  const from = Number(p.get("from") ?? 0);
  return {
    url: replayFile(name),
    name,
    speed: p.get("speed") === "4" ? 4 : 1,
    fromMinutes: Number.isFinite(from) && from > 0 ? from : 0,
  };
}

/**
 * `?hud=1` shows the frame-time readout (design plan §5.5) in any build, so the owner can
 * read it on the phone; `?tier=2d` or `?tier=high` fixes the quality tier (development
 * only, for checking the 2D fallback or a slow machine).
 */
export function rideFlags(): { hud: boolean; tier: "high" | "2d" | null } {
  const p = params();
  const tier = import.meta.env.DEV ? p.get("tier") : null;
  return { hud: p.get("hud") === "1", tier: tier === "high" || tier === "2d" ? tier : null };
}
