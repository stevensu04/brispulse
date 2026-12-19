// The Replay page (design plan §4.8): the Ride view playing a recorded CityCat ride, on
// GitHub Pages. A slim header says what this is and links to the live app; everything
// else is the same Ride view the live app uses, fed by the replay data source.

import { ExternalLink } from "lucide-react";
import { RideView } from "../views/RideView";
import { REPLAYS, replayFromSearch } from "./replays";

const LIVE_APP = "https://brispulse.onrender.com/#/map";
const SOURCE = "https://github.com/stevensu04/brispulse";

export function ReplayPage({ search }: { search: string }) {
  const { choice, spec } = replayFromSearch(search);
  const keep = new URLSearchParams(search);
  const linkTo = (name: string) => {
    const p = new URLSearchParams();
    p.set("trip", name);
    if (keep.get("speed") === "4") p.set("speed", "4");
    if (keep.get("hud") === "1") p.set("hud", "1");
    return `?${p.toString()}`;
  };
  return (
    <div className="shell replay-page">
      <header className="topbar">
        <a className="brand" href={SOURCE} aria-label="BrisPulse source code on GitHub">
          <span className="brand-dot" aria-hidden="true" />
          BrisPulse
        </a>
        <nav className="replay-nav" aria-label="Recorded rides">
          {REPLAYS.map((r) => (
            <a key={r.name} href={linkTo(r.name)} aria-current={r.name === choice.name ? "page" : undefined} title={r.summary}>
              {r.title}
            </a>
          ))}
        </nav>
        <a className="replay-live" href={LIVE_APP}>
          Live app
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      </header>
      <main id="main" className="main is-map">
        <h1 className="sr-only">
          Ride replay: {choice.title}, {choice.summary}
        </h1>
        <RideView key={`${spec.name}-${spec.speed}-${spec.fromMinutes}`} tripId={null} replay={spec} page="replay" />
      </main>
    </div>
  );
}
