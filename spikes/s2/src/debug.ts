// Prints the estimator's step-by-step trace for one recording (spike debugging aid).
//   node --experimental-strip-types spikes/s2/src/debug.ts <recording.json>
import { DEFAULTS, Estimator } from "./estimator.ts";
import { Polyline, haversine } from "./geo.ts";
import { loadRecording, predictions, report, stopInputs } from "./recording.ts";

const rec = loadRecording(process.argv[2]);
const mode = rec.route_type === 4 ? "ferry" : "bus";
const shape = new Polyline(rec.shape.map(([lat, lon]) => ({ lat, lon })));
const est = new Estimator(shape, stopInputs(rec), DEFAULTS[mode]);
console.log("shape", Math.round(shape.length), "m; stops:", est.stops.map((s) => `${s.seq}@${Math.round(s.s)}`).join(" "));
let last = -Infinity;
for (const sample of rec.samples) {
  const r = report(sample);
  const fmt = (t: number) => new Date(t * 1000).toLocaleTimeString("en-AU", { timeZone: "Australia/Brisbane", hour12: false });
  if (r && r.t > last) {
    last = r.t;
    const prior = est.target(r.t);
    const err = prior === null ? null : Math.round(haversine(est.pointAt(prior), r));
    const pr = predictions(sample);
    if (pr) est.onPredictions(pr, sample.u_ts ?? sample.t);
    const outcome = est.onReport(r, sample.t);
    const g = shape.project(r);
    const next = sample.u?.[0];
    console.log(fmt(r.t), "prior", prior?.toFixed(0), "err", err, outcome, "->", est.target(r.t)?.toFixed(0),
      "global", g.s.toFixed(0), "off", g.offset.toFixed(0), "vseq", sample.v?.seq, "next", next?.[0], next?.[2] ? fmt(next[2]) : null, "delay", next?.[4]);
  } else {
    const pr = predictions(sample);
    if (pr) est.onPredictions(pr, sample.u_ts ?? sample.t);
  }
}
