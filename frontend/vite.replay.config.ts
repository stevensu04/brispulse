/// <reference types="vitest/config" />
// The Replay page's build (design plan §4.8): only replay.html, with every path under
// /brispulse/ for GitHub Pages, into dist-replay/. pages.yml copies the result into
// dist-pages/ with the recordings, the landmarks and shapes.json. The main app's build
// (vite.config.ts, served by the backend at /) is unchanged.
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  base: "/brispulse/",
  // The models come from the same GitHub Pages site as the page itself, so the page
  // talks only to its own origin and to OpenFreeMap.
  define: { "import.meta.env.VITE_LANDMARKS_BASE": JSON.stringify("/brispulse/landmarks/") },
  build: {
    // One chunk on purpose: the page is only the Ride view (538 kB gzipped, within the
    // design's 600 kB budget for a Ride visit, §5.1).
    chunkSizeWarningLimit: 2100,
    outDir: "dist-replay",
    emptyOutDir: true,
    rollupOptions: {
      // Relative to the project root (this folder), where npm runs the build.
      input: { replay: "replay.html" },
    },
  },
});
