// BrisPulse Phase 0 spikes S3 (3D layer performance) and S4 (Wake Lock in a Safari tab).
// Static page, no build step. See README.md in this folder for the test procedure.
import * as maplibregl from "https://cdn.jsdelivr.net/npm/maplibre-gl@6.18.0/dist/maplibre-gl.mjs";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const VERSIONS = { maplibre: "6.18.0", three: "0.186.1" };
const PAGE_VERSION = "s3s4-2"; // keep in step with the ?v= on app.js in index.html

// ---------------------------------------------------------------------------
// Geography (BRISPULSE-RIDE-MODE-DESIGN.md §3.7, §6 Phase 0)
// ---------------------------------------------------------------------------
const ORIGIN = [153.0275, -27.4725]; // three.js local-metre origin, centre of the MVP zone
const ZONE = { west: 153.013, east: 153.042, south: -27.487, north: -27.458 };
const WHEEL = [153.0208953, -27.4753229]; // OSM node 2512789117, attraction=big_wheel
const TEST_LANDMARK = [153.0306, -27.4768]; // City Botanic Gardens, inside the Gardens Point bend
// Brisbane River centreline, OSM ways 27165909 and 29124796 (waterway=river), clipped to the
// MVP zone, in downstream order (Kurilpa → South Bank → Gardens Point → Kangaroo Point → Story Bridge).
const RIVER = [
  [153.013856, -27.468864], [153.015998, -27.468413], [153.016452, -27.468421], [153.017126, -27.468604],
  [153.017446, -27.468808], [153.01852, -27.46984], [153.020133, -27.471465], [153.022159, -27.473998],
  [153.023327, -27.475377], [153.024468, -27.476755], [153.025309, -27.47843], [153.026077, -27.479588],
  [153.026954, -27.480427], [153.028338, -27.480977], [153.02973, -27.480905], [153.031034, -27.4806],
  [153.031815, -27.479854], [153.032408, -27.478834], [153.032893, -27.477882], [153.033137, -27.474955],
  [153.03288, -27.472742], [153.032777, -27.471912], [153.032442, -27.470404], [153.032142, -27.468911],
  [153.032279, -27.467526], [153.032375, -27.4667], [153.033193, -27.465111], [153.034308, -27.463973],
  [153.035549, -27.463786], [153.036538, -27.463923], [153.037771, -27.464933], [153.038506, -27.467068],
  [153.039324, -27.470139], [153.039941, -27.472476], [153.040821, -27.473982],
];

const params = new URLSearchParams(location.search);
const pixelRatioParam = params.has("pr") ? Number(params.get("pr")) : undefined; // test-only override
const runMinutesOverride = params.has("mins") ? Number(params.get("mins")) : undefined; // test-only override

// Local metres: x east, y up, z south, around ORIGIN (same frame as MapLibre's three.js example).
const originMc = maplibregl.MercatorCoordinate.fromLngLat(ORIGIN, 0);
const metreInMerc = originMc.meterInMercatorCoordinateUnits();
function toLocal([lng, lat]) {
  const mc = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
  return { x: (mc.x - originMc.x) / metreInMerc, z: (mc.y - originMc.y) / metreInMerc };
}
function bearingDeg(a, b) { // bearing from local point a to b, degrees clockwise from north
  return (Math.atan2(b.x - a.x, -(b.z - a.z)) * 180) / Math.PI;
}

// River path with cumulative distance, in local metres.
const path = RIVER.map(toLocal);
const cum = [0];
for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z));
const PATH_LENGTH = cum[cum.length - 1];
function pointAt(s) {
  s = Math.max(0, Math.min(PATH_LENGTH, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < s) i++;
  const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  const [lng0, lat0] = RIVER[i - 1], [lng1, lat1] = RIVER[i];
  return { lng: lng0 + (lng1 - lng0) * t, lat: lat0 + (lat1 - lat0) * t,
           x: path[i - 1].x + (path[i].x - path[i - 1].x) * t, z: path[i - 1].z + (path[i].z - path[i - 1].z) * t };
}

// Wheel orientation: the wheel's plane runs along the bank, its face towards the nearest river point.
function nearestOnRiver(p) {
  let best = null;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
    const q = { x: a.x + dx * t, z: a.z + dz * t }, d = Math.hypot(q.x - p.x, q.z - p.z);
    if (!best || d < best.d) best = { ...q, d };
  }
  return best;
}
const wheelLocal = toLocal(WHEEL);
const wheelRiver = nearestOnRiver(wheelLocal);
const WHEEL_FACE_BEARING = bearingDeg(wheelLocal, wheelRiver); // direction the wheel's face points
// glTF wheel lies in its XY plane (face normal +Z = south in this frame). Rotating by θ about +Y
// turns +Z into (sin θ, 0, cos θ); a bearing b is (sin b, 0, −cos b), so θ = π − b.
const WHEEL_ROTATION_Y = Math.PI - (WHEEL_FACE_BEARING * Math.PI) / 180;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const pad = (n, w = 2) => String(n).padStart(w, "0");
function clock(d = new Date()) { return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; }
function mmss(ms) { const s = Math.max(0, Math.floor(ms / 1000)); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; }
function isoLocal(d) {
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} UTC${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}
function median(xs) { if (!xs.length) return NaN; const a = [...xs].sort((p, q) => p - q), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const errors = [];
function noteError(msg) { errors.push(`${clock()} ${msg}`); if (errors.length > 50) errors.shift(); console.warn(msg); }
window.addEventListener("error", (e) => noteError(`error: ${e.message}`));
window.addEventListener("unhandledrejection", (e) => noteError(`unhandled rejection: ${e.reason && (e.reason.message || e.reason)}`));

try { $("device").value = localStorage.getItem("s3s4-device") || ""; } catch {}
$("device").addEventListener("input", () => { try { localStorage.setItem("s3s4-device", $("device").value); } catch {} });

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------
const wheelView = { center: WHEEL, zoom: 17, pitch: 60, bearing: (WHEEL_FACE_BEARING + 180) % 360 };
const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/positron",
  ...wheelView,
  maxPitch: 70,
  ...(pixelRatioParam ? { pixelRatio: pixelRatioParam } : {}),
  attributionControl: { compact: true },
});
window.__map = map; // for inspection in Web Inspector

map.on("error", (e) => noteError(`map: ${e.error ? e.error.message : e.type}`));

map.on("load", () => {
  const firstSymbol = map.getStyle().layers.find((l) => l.type === "symbol");
  map.addLayer({
    id: "bldg-3d",
    type: "fill-extrusion",
    source: "openmaptiles",
    "source-layer": "building",
    minzoom: 14,
    filter: ["!=", ["get", "hide_3d"], true],
    paint: {
      "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 0], 0, "#d4d7d9", 60, "#e6e8e9", 150, "#f6f7f7"],
      "fill-extrusion-height": ["coalesce", ["get", "render_height"], 0],
      "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
      "fill-extrusion-opacity": 1,
    },
  }, firstSymbol && firstSymbol.id);
  map.addSource("anchors", { type: "geojson", data: { type: "FeatureCollection", features: [
    { type: "Feature", properties: { name: "Wheel OSM node" }, geometry: { type: "Point", coordinates: WHEEL } },
    { type: "Feature", properties: { name: "Test landmark" }, geometry: { type: "Point", coordinates: TEST_LANDMARK } },
  ] } });
  map.addLayer({ id: "anchors", type: "circle", source: "anchors",
    paint: { "circle-radius": 4, "circle-color": "#d81b60", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } }, "bldg-3d");
  map.addLayer(threeLayer);
});

// ---------------------------------------------------------------------------
// three.js custom layer
// ---------------------------------------------------------------------------
const three = { renderer: null, scene: new THREE.Scene(), camera: new THREE.Camera(), drawCalls: 0, triangles: 0, wheelLoaded: false, wheelTriangles: 0 };
const localToMerc = new THREE.Matrix4()
  .makeTranslation(originMc.x, originMc.y, originMc.z)
  .scale(new THREE.Vector3(metreInMerc, -metreInMerc, metreInMerc))
  .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));

three.scene.add(new THREE.AmbientLight(0xffffff, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(120, 260, -180); // from the north-north-east and high, as in Brisbane
three.scene.add(sun);

// Synthetic 20,000-triangle test landmark (S3): a torus knot, 250 × 40 segments × 2 = 20,000 triangles.
{
  const geom = new THREE.TorusKnotGeometry(22, 6, 250, 40, 2, 3);
  geom.computeBoundingBox();
  const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: 0xe07a3f, roughness: 0.85, metalness: 0, flatShading: true }));
  const p = toLocal(TEST_LANDMARK);
  mesh.position.set(p.x, -geom.boundingBox.min.y + 2, p.z); // stands on the ground, 2 m clearance
  mesh.name = "test-landmark-20k";
  three.scene.add(mesh);
  three.testTriangles = geom.index.count / 3;
}

new GLTFLoader().load("./assets/wheel-of-brisbane.glb", (gltf) => {
  const root = gltf.scene;
  root.position.set(wheelLocal.x, 0, wheelLocal.z);
  root.rotation.y = WHEEL_ROTATION_Y;
  root.name = "wheel-of-brisbane";
  root.traverse((o) => { if (o.isMesh) three.wheelTriangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
  three.scene.add(root);
  three.wheelLoaded = true;
  map.triggerRepaint();
}, undefined, (err) => noteError(`wheel GLB failed: ${err && err.message}`));

const threeLayer = {
  id: "three-landmarks",
  type: "custom",
  renderingMode: "3d",
  onAdd(m, gl) {
    three.renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl });
    three.renderer.autoClear = false;
  },
  render(gl, args) {
    three.camera.projectionMatrix.fromArray(args.defaultProjectionData.mainMatrix).multiply(localToMerc);
    three.camera.projectionMatrixInverse.copy(three.camera.projectionMatrix).invert();
    three.renderer.resetState();
    three.renderer.render(three.scene, three.camera);
    three.drawCalls = three.renderer.info.render.calls;
    three.triangles = three.renderer.info.render.triangles;
  },
};

map.on("webglcontextlost", () => noteError("WebGL context lost"));

// ---------------------------------------------------------------------------
// Frame statistics: every frame MapLibre draws fires "render".
// ---------------------------------------------------------------------------
const frames = []; // { t, dt } over the last 5 s
let lastFrameT = 0, skipNextDelta = false;
map.on("render", () => {
  const t = performance.now();
  const dt = lastFrameT ? t - lastFrameT : 0;
  lastFrameT = t;
  const usable = dt > 0 && !skipNextDelta;
  skipNextDelta = false;
  frames.push({ t, dt: usable ? dt : 0 });
  while (frames.length && frames[0].t < t - 5000) frames.shift();
  if (run && !run.done) {
    run.framesSinceSample++;
    run.totalFrames++;
    if (usable) {
      run.sampleWorst = Math.max(run.sampleWorst, dt);
      run.worstFrame = Math.max(run.worstFrame, dt);
      if (dt > 50) run.longFrames++;
    }
    run.maxDraw = Math.max(run.maxDraw, three.drawCalls);
    run.maxTris = Math.max(run.maxTris, three.triangles);
  }
});
function fiveSecond() {
  const now = performance.now();
  const recent = frames.filter((f) => f.t >= now - 5000);
  if (recent.length < 2) return { fps: 0, avgMs: NaN, worstMs: NaN, idle: true };
  const span = recent[recent.length - 1].t - recent[0].t; // first to last frame drawn, so idle time does not count
  const fps = ((recent.length - 1) / span) * 1000;
  const worst = Math.max(...recent.map((f) => f.dt));
  return { fps, avgMs: 1000 / fps, worstMs: worst, idle: now - recent[recent.length - 1].t > 1000 };
}

let buildings = { features: 0, parts: 0, ms: 0 };
function countBuildings() {
  if (!map.getLayer("bldg-3d")) return buildings;
  const t0 = performance.now();
  const fs = map.queryRenderedFeatures({ layers: ["bldg-3d"] });
  let parts = 0;
  for (const f of fs) parts += f.geometry.type === "MultiPolygon" ? f.geometry.coordinates.length : 1;
  buildings = { features: fs.length, parts, ms: performance.now() - t0 };
  skipNextDelta = true; // keep the counting cost out of the frame-time numbers
  return buildings;
}

// ---------------------------------------------------------------------------
// Stress run: the camera follows the river downstream like a CityCat, then turns back.
// ---------------------------------------------------------------------------
let run = null, lastRun = null;
function startRun(minutes) {
  if (run && !run.done) return;
  const mins = runMinutesOverride || minutes;
  const durationMs = mins * 60000;
  const speed = PATH_LENGTH / 600; // one downstream pass in 10 minutes
  run = {
    label: `${mins}-min run`, mins, durationMs, speed, startPerf: performance.now(), startWall: new Date(),
    s: 0, dir: 1, bearing: null, lastTick: performance.now(), lastSampleT: performance.now(),
    framesSinceSample: 0, totalFrames: 0, sampleWorst: 0, worstFrame: 0, longFrames: 0, maxDraw: 0, maxTris: 0,
    maxParts: 0, samples: [], interruptions: [], hiddenAt: null, done: false, stoppedEarly: false,
    errorsAtStart: errors.length,
  };
  lastRun = run;
  frames.length = 0; lastFrameT = 0;
  setCollapsed(true); // measure the full-screen view; tap "Show" to watch the log
  applyPadding();
  $("runLog").hidden = false;
  $("runLog").textContent = "";
  runLog(`start ${run.label}, path ${(PATH_LENGTH / 1000).toFixed(2)} km, ${run.speed.toFixed(1)} m/s`);
  if (wakeLock.supported && !wakeLock.enabled) { $("wlToggle").checked = true; setWakeLock(true, "run start"); }
  $("run10").disabled = $("run30").disabled = true; $("stop").disabled = false;
  for (const id of ["viewWheel", "viewTop", "viewTest"]) $(id).disabled = true;
  requestAnimationFrame(tick);
}
function runLog(line) {
  const el = $("runLog");
  el.textContent += `${el.textContent ? "\n" : ""}${line}`;
  el.scrollTop = el.scrollHeight;
}
function tick(now) {
  if (!run || run.done) return;
  const dt = Math.min(now - run.lastTick, 100) / 1000; // clamp so a pause does not jump the camera
  run.lastTick = now;
  run.s += run.speed * dt * run.dir;
  if (run.s >= PATH_LENGTH) { run.s = PATH_LENGTH; run.dir = -1; }
  if (run.s <= 0) { run.s = 0; run.dir = 1; }
  const here = pointAt(run.s), ahead = pointAt(run.s + 40 * run.dir);
  const target = bearingDeg(here, ahead);
  if (run.bearing === null) run.bearing = target;
  const diff = ((target - run.bearing + 540) % 360) - 180;
  run.bearing += diff * (1 - Math.exp(-dt / 1.5));
  const elapsed = now - run.startPerf;
  const zoom = 16.5 + Math.sin((2 * Math.PI * elapsed) / 120000); // 15.5 … 17.5, two-minute cycle
  // Sway ±40° around the direction of travel (50-s cycle), so both banks, the buildings and the
  // landmarks come into a portrait phone's view; a camera fixed on the river would show mostly water.
  const sway = 40 * Math.sin((2 * Math.PI * elapsed) / 50000);
  map.jumpTo({ center: [here.lng, here.lat], zoom, pitch: 60, bearing: run.bearing + sway });

  if (now - run.lastSampleT >= 10000) takeSample(now);
  if (elapsed >= run.durationMs) { finishRun(false); return; }
  requestAnimationFrame(tick);
}
function takeSample(now) {
  const elapsed = now - run.startPerf;
  const fps = (run.framesSinceSample / (now - run.lastSampleT)) * 1000;
  const b = countBuildings();
  run.maxParts = Math.max(run.maxParts, b.parts);
  const sample = { t: elapsed, fps, worst: run.sampleWorst, parts: b.parts, zoom: map.getZoom(), draw: three.drawCalls, tris: three.triangles };
  run.samples.push(sample);
  runLog(`${mmss(elapsed)}  ${f1(fps).padStart(5)} fps  worst ${f1(sample.worst).padStart(6)} ms  bldg ${String(b.parts).padStart(5)}  3D ${sample.draw}/${sample.tris}  z${sample.zoom.toFixed(1)}`);
  run.lastSampleT = now; run.framesSinceSample = 0; run.sampleWorst = 0;
}
function finishRun(early) {
  if (!run || run.done) return;
  if (performance.now() - run.lastSampleT >= 5000) takeSample(performance.now()); // last partial window
  run.done = true; run.stoppedEarly = early; run.endPerf = performance.now();
  const fpsList = run.samples.map((s) => s.fps);
  run.summary = {
    median: median(fpsList), min: fpsList.length ? Math.min(...fpsList) : NaN,
    mean: (run.totalFrames / (run.endPerf - run.startPerf)) * 1000,
  };
  runLog(`end${early ? " (stopped early)" : ""}: median ${f1(run.summary.median)} fps, min ${f1(run.summary.min)} fps, mean ${f1(run.summary.mean)} fps`);
  $("run10").disabled = $("run30").disabled = false; $("stop").disabled = true;
  for (const id of ["viewWheel", "viewTop", "viewTest"]) $(id).disabled = false;
  updateRunStatus();
  setCollapsed(false);
  applyPadding();
}
function verdict(r) {
  if (!r || !r.summary) return "no completed run";
  if (r.stoppedEarly || r.interruptions.length) return "INVALID (stopped early or interrupted)";
  if (r.mins < 10) return `INCOMPLETE (${r.mins}-min run; the criterion needs 10 min)`;
  return r.summary.min >= 30 ? "PASS (every 10-s sample ≥ 30 fps)" : "FAIL (a 10-s sample fell below 30 fps)";
}
function updateRunStatus() {
  const el = $("runStatus");
  if (!lastRun) return;
  if (!lastRun.done) {
    el.className = "status";
    el.textContent = `${lastRun.label}: ${mmss(performance.now() - lastRun.startPerf)} / ${mmss(lastRun.durationMs)}. Do not touch the map.`;
  } else {
    const v = verdict(lastRun);
    el.className = `status ${v.startsWith("PASS") ? "good" : v.startsWith("FAIL") || v.startsWith("INVALID") ? "bad" : "muted"}`;
    el.textContent = `${lastRun.label} done: median ${f1(lastRun.summary.median)} fps, min ${f1(lastRun.summary.min)} fps → iPhone 13 Pro criterion ${v}. Tap "Copy results".`;
  }
}
$("run10").addEventListener("click", () => startRun(10));
$("run30").addEventListener("click", () => startRun(30));
$("stop").addEventListener("click", () => finishRun(true));
// The view buttons hide the panel so the whole screen shows the map; "Show" brings it back.
$("viewWheel").addEventListener("click", () => { setCollapsed(true); map.easeTo({ ...wheelView, duration: 1200 }); });
$("viewTop").addEventListener("click", () => { setCollapsed(true); map.easeTo({ center: WHEEL, zoom: 18.5, pitch: 0, bearing: 0, duration: 1200 }); });
$("viewTest").addEventListener("click", () => {
  setCollapsed(true);
  const p = toLocal(TEST_LANDMARK), r = nearestOnRiver(p);
  map.easeTo({ center: TEST_LANDMARK, zoom: 16.5, pitch: 60, bearing: bearingDeg(r, p), duration: 1200 });
});
function setCollapsed(c) {
  $("panel").classList.toggle("collapsed", c);
  $("collapse").textContent = c ? "Show" : "Hide";
  $("collapse").setAttribute("aria-expanded", String(!c));
}
$("collapse").addEventListener("click", () => setCollapsed(!$("panel").classList.contains("collapsed")));
// Keep the map's centre in the part of the screen the panel does not cover.
// During a run the river point sits in the lower part of the screen, like a follow camera showing what lies ahead.
function applyPadding() {
  const top = run && !run.done ? Math.round(window.innerHeight * 0.3) : 0;
  map.setPadding({ top, left: 0, right: 0, bottom: $("panel").offsetHeight });
}
new ResizeObserver(applyPadding).observe($("panel"));
window.addEventListener("resize", applyPadding);

// ---------------------------------------------------------------------------
// S4 Wake Lock
// ---------------------------------------------------------------------------
const wakeLock = {
  supported: "wakeLock" in navigator, enabled: false, sentinel: null, events: [], grantedAt: null,
  longestHold: 0, grants: 0, reacquired: 0, failures: 0, releases: 0, pendingReason: null,
};
function wlLog(msg) {
  const line = `${clock()}  ${msg}`;
  wakeLock.events.push(line);
  const el = $("wlLog");
  el.textContent += `${el.textContent ? "\n" : ""}${line}`;
  el.scrollTop = el.scrollHeight;
}
function endHold() {
  if (wakeLock.grantedAt) {
    wakeLock.longestHold = Math.max(wakeLock.longestHold, Date.now() - wakeLock.grantedAt);
    wakeLock.grantedAt = null;
  }
}
async function requestWakeLock(reason) {
  if (!wakeLock.supported || !wakeLock.enabled) return;
  if (wakeLock.sentinel && !wakeLock.sentinel.released) return;
  wlLog(`requested (${reason})`);
  try {
    const s = await navigator.wakeLock.request("screen");
    if (!wakeLock.enabled) { await s.release(); return; }
    wakeLock.sentinel = s;
    wakeLock.grantedAt = Date.now();
    const again = reason !== "toggle on" && reason !== "run start";
    if (again) { wakeLock.reacquired++; wlLog("re-acquired"); } else { wakeLock.grants++; wlLog("granted"); }
    s.addEventListener("release", () => {
      wakeLock.releases++;
      endHold();
      wlLog(`released (visibility ${document.visibilityState}${wakeLock.enabled ? "" : ", toggle off"})`);
      updateWakeLockStatus();
    });
  } catch (e) {
    wakeLock.failures++;
    wlLog(`failed: ${e.name}${e.message ? ` (${e.message})` : ""}`);
  }
  updateWakeLockStatus();
}
async function setWakeLock(on, reason) {
  wakeLock.enabled = on;
  wlLog(on ? `toggle on (${reason})` : "toggle off");
  if (on) await requestWakeLock(reason === "run start" ? "run start" : "toggle on");
  else if (wakeLock.sentinel && !wakeLock.sentinel.released) await wakeLock.sentinel.release();
  updateWakeLockStatus();
}
function updateWakeLockStatus() {
  const held = wakeLock.sentinel && !wakeLock.sentinel.released;
  const current = held && wakeLock.grantedAt ? Date.now() - wakeLock.grantedAt : 0;
  const longest = Math.max(wakeLock.longestHold, current);
  const el = $("wlStatus");
  el.className = `status ${held ? "good" : wakeLock.enabled ? "bad" : "muted"}`;
  el.textContent = `${held ? "Lock held" : wakeLock.enabled ? "Lock NOT held" : "Off"} · this hold ${mmss(current)} · longest ${mmss(longest)} · grants ${wakeLock.grants}, re-acquired ${wakeLock.reacquired}, released ${wakeLock.releases}, failed ${wakeLock.failures}`;
}
$("wlSupport").textContent = wakeLock.supported ? "navigator.wakeLock: available" : "navigator.wakeLock: NOT available";
$("wlSupport").className = `status ${wakeLock.supported ? "good" : "bad"}`;
$("wlToggle").disabled = !wakeLock.supported;
wlLog(`page loaded; navigator.wakeLock ${wakeLock.supported ? "exists" : "missing"}; secure context ${window.isSecureContext}`);
$("wlToggle").addEventListener("change", (e) => setWakeLock(e.target.checked, "toggle"));
document.addEventListener("visibilitychange", () => {
  wlLog(`visibility → ${document.visibilityState}`);
  if (run && !run.done) {
    if (document.visibilityState === "hidden") run.hiddenAt = performance.now();
    else if (run.hiddenAt !== null) {
      const gone = performance.now() - run.hiddenAt;
      run.interruptions.push(gone);
      runLog(`page hidden for ${(gone / 1000).toFixed(1)} s: this run is no longer valid for S3`);
      run.hiddenAt = null;
    }
  }
  if (document.visibilityState === "visible") requestWakeLock("visible again");
});
// Heartbeat: a long gap means the page was suspended (for example the screen locked anyway).
let lastBeat = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - lastBeat > 5000) wlLog(`page did not run for ${((now - lastBeat) / 1000).toFixed(1)} s`);
  lastBeat = now;
  updateWakeLockStatus();
}, 1000);

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------
let hudCount = 0;
setInterval(() => {
  if (++hudCount % 10 === 1 && (!run || run.done)) countBuildings(); // idle: refresh every 5 s; during a run it is counted with each 10-s sample
  const fs = fiveSecond();
  const elapsed = run && !run.done ? mmss(performance.now() - run.startPerf) : lastRun ? `${mmss(lastRun.endPerf - lastRun.startPerf)} (ended)` : "–";
  const fpsClass = fs.idle ? "" : fs.fps >= 30 ? "good" : "bad";
  const c = map.getCanvas();
  $("hud").innerHTML = [
    `<span class="${fpsClass}">fps (5 s)   ${fs.idle ? "idle: map not repainting" : f1(fs.fps)}</span>`,
    `frame ms    ${fs.idle ? "–" : `avg ${f1(fs.avgMs)}  worst ${f1(fs.worstMs)}`}`,
    `three.js    ${three.drawCalls} draw calls, ${three.triangles.toLocaleString("en")} tris`,
    `buildings   ${buildings.parts.toLocaleString("en")} parts in ${buildings.features} features (${f1(buildings.ms)} ms)`,
    `elapsed     ${elapsed}`,
    `camera      z${map.getZoom().toFixed(2)} pitch ${map.getPitch().toFixed(0)}° bearing ${map.getBearing().toFixed(0)}°`,
    `canvas      ${c.width}×${c.height} @${map.getPixelRatio()}x`,
    `wheel       ${three.wheelLoaded ? `loaded, ${three.wheelTriangles} tris, face ${WHEEL_FACE_BEARING.toFixed(0)}°` : "loading…"}`,
    errors.length ? `<span class="bad">errors      ${errors.length} (last: ${errors[errors.length - 1].slice(13, 70)})</span>` : `errors      none`,
  ].join("\n");
  if (run) updateRunStatus();
}, 500);

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------
function resultsText() {
  const L = [];
  const r = lastRun;
  L.push(`BrisPulse spike S3/S4 results (${PAGE_VERSION}, MapLibre ${VERSIONS.maplibre}, three.js ${VERSIONS.three})`);
  L.push(`Device label: ${$("device").value || "(not set)"}`);
  L.push(`User agent: ${navigator.userAgent}`);
  L.push(`Screen ${screen.width}×${screen.height} @${window.devicePixelRatio}x, canvas ${map.getCanvas().width}×${map.getCanvas().height} @${map.getPixelRatio()}x, page ${location.href}`);
  L.push(`Copied at: ${isoLocal(new Date())}`);
  L.push("");
  L.push("S3 · 3D layer performance");
  if (!r) L.push("  no run started");
  else {
    L.push(`  Run: ${r.label}, started ${isoLocal(r.startWall)}, ${r.done ? `lasted ${mmss(r.endPerf - r.startPerf)}${r.stoppedEarly ? " (stopped early)" : ""}` : `still running at ${mmss(performance.now() - r.startPerf)}`}`);
    L.push(`  Path: Brisbane River downstream ${(PATH_LENGTH / 1000).toFixed(2)} km at ${r.speed.toFixed(1)} m/s, zoom 15.5-17.5 (2-min cycle), pitch 60°, bearing sway ±40° (50-s cycle)`);
    if (r.summary) {
      L.push(`  FPS over 10-s samples: median ${f1(r.summary.median)}, min ${f1(r.summary.min)}, mean over run ${f1(r.summary.mean)}`);
      L.push(`  iPhone 13 Pro go criterion (>= 30 fps for 10 min): ${verdict(r)}`);
    }
    L.push(`  Frames: ${r.totalFrames}, longer than 50 ms: ${r.longFrames}, worst ${f1(r.worstFrame)} ms`);
    L.push(`  three.js max: ${r.maxDraw} draw calls, ${r.maxTris.toLocaleString("en")} triangles (wheel ${three.wheelTriangles}, test landmark ${three.testTriangles})`);
    L.push(`  Rendered building parts, max: ${r.maxParts.toLocaleString("en")}`);
    L.push(`  Interruptions (page hidden): ${r.interruptions.length ? r.interruptions.map((ms) => `${(ms / 1000).toFixed(1)} s`).join(", ") : "none"}`);
    L.push("  Samples (elapsed, fps, worst frame ms, building parts, three.js draw calls/triangles, zoom):");
    for (const s of r.samples) L.push(`    ${mmss(s.t)} ${f1(s.fps)} ${f1(s.worst)} ${s.parts} ${s.draw}/${s.tris} ${s.zoom.toFixed(1)}`);
  }
  L.push("");
  L.push("S4 · Wake Lock");
  const held = wakeLock.sentinel && !wakeLock.sentinel.released;
  const longest = Math.max(wakeLock.longestHold, held && wakeLock.grantedAt ? Date.now() - wakeLock.grantedAt : 0);
  L.push(`  navigator.wakeLock: ${wakeLock.supported ? "available" : "missing"}; secure context ${window.isSecureContext}; now ${held ? "held" : "not held"}`);
  L.push(`  Longest continuous hold: ${mmss(longest)}; grants ${wakeLock.grants}, re-acquired ${wakeLock.reacquired}, released ${wakeLock.releases}, failed ${wakeLock.failures}`);
  L.push(`  30-min hold criterion: ${longest >= 30 * 60000 ? "PASS" : "not yet reached"}`);
  L.push("  Events:");
  const ev = wakeLock.events.length > 200 ? [`(first ${wakeLock.events.length - 200} events omitted)`, ...wakeLock.events.slice(-200)] : wakeLock.events;
  for (const e of ev) L.push(`    ${e}`);
  L.push("");
  L.push(`Errors: ${errors.length ? "" : "none"}`);
  for (const e of errors) L.push(`  ${e}`);
  return L.join("\n");
}
$("copy").addEventListener("click", async () => {
  const text = resultsText();
  const box = $("results");
  box.value = text;
  box.style.display = "block";
  try {
    await navigator.clipboard.writeText(text);
    $("copyStatus").textContent = "Copied. Paste it into the chat.";
  } catch {
    box.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    $("copyStatus").textContent = ok ? "Copied. Paste it into the chat." : "Copy failed: select the text below and copy it by hand.";
  }
});
window.__s3s4 = { map, three, wakeLock, resultsText, startRun, finishRun, PATH_LENGTH, WHEEL_FACE_BEARING, get run() { return run; } };
