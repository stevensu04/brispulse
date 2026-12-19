// Entry point of the Replay page (replay.html, design plan §4.8). It mounts only the
// Ride view with a recorded ride: no App, no API client, no request to the backend.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ReplayPage } from "./replay/ReplayPage";
import "./styles/tokens.css";
import "./styles/app.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ReplayPage search={window.location.search} />
  </StrictMode>,
);
