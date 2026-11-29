/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

/**
 * Development only: serves the repository's `landmarks/` and `replays/` folders at
 * `/__repo/`, so the Ride view can load a model or a recorded ride before it is
 * published on GitHub Pages (see src/ride/scene/config.ts). Production builds read them
 * from GitHub Pages.
 */
function repoData(): Plugin {
  const root = new URL("../", import.meta.url);
  const types: Record<string, string> = { json: "application/json", glb: "model/gltf-binary" };
  return {
    name: "brispulse-repo-data",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__repo/", (req, res, next) => {
        const path = decodeURIComponent(((req as { url?: string }).url ?? "").split("?")[0] ?? "").replace(/^\//, "");
        const match = /^(?:landmarks|replays)\/[\w.-]+\.(json|glb)$/.exec(path);
        if (!match) return next();
        try {
          const body = readFileSync(new URL(path, root));
          res.setHeader("Content-Type", types[match[1] ?? ""] ?? "application/octet-stream");
          res.setHeader("Cache-Control", "no-cache");
          res.end(body);
        } catch {
          res.statusCode = 404;
          res.end();
        }
      });
    },
  };
}

// In development the API runs separately (uvicorn on port 8000, or wherever
// BRISPULSE_API_PROXY points); in production the backend serves these files itself, so
// the app always calls its own origin.
export default defineConfig(({ mode }) => ({
  plugins: [react(), repoData()],
  server: {
    proxy: { "/api": loadEnv(mode, ".", "BRISPULSE_").BRISPULSE_API_PROXY ?? "http://127.0.0.1:8000" },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    restoreMocks: true,
  },
}));
