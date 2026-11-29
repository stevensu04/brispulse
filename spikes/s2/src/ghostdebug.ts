// Prints the largest on-time-position leads for one recording (spike debugging aid).
//   node --experimental-strip-types spikes/s2/src/ghostdebug.ts <recording.json>
import { DEFAULTS, Estimator } from "./estimator.ts";
import { Polyline } from "./geo.ts";
import { loadRecording, predictions, report, stopInputs } from "./recording.ts";

const rec = loadRecording(process.argv[2]);
const shape = new Polyline(rec.shape.map(([lat, lon]) => ({ lat, lon })));
const est = new Estimator(shape, stopInputs(rec), DEFAULTS[rec.route_type === 4 ? "ferry" : "bus"]);
const fmt = (t: number) => new Date(t * 1000).toLocaleTimeString("en-AU", { timeZone: "Australia/Brisbane", hour12: false });
const out: string[] = [];
for (const sample of rec.samples) {
  const p = predictions(sample);
  if (p?.length) est.onPredictions(p, sample.u_ts ?? sample.t);
  const r = report(sample);
  if (r && est.isOnRoute(r)) est.onReport(r, sample.t);
  const s = est.displayed(sample.t);
  const g = est.ghost(sample.t);
  const i = est.nextStopIndex(sample.t);
  if (s !== null && g !== null) out.push(`${fmt(sample.t)} s=${s.toFixed(0)} ghost=${g.toFixed(0)} lead=${(g - s).toFixed(0)} next=${i !== null ? est.stops[i].seq : "-"} delay=${est.delayAtNextStop(sample.t)}`);
}
console.log(out.filter((_, k) => k % 8 === 0).join("\n"));
