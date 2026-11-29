// @vitest-environment node
import { describe, expect, it } from "vitest";
import { decodePolyline, resolveShape, type ShapePack } from "./shapes";

// Google's documented example: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453).
const EXAMPLE = "_p~iF~ps|U_ulLnnqC_mqNvxq`@";

/** The encoder from the M6.1 packing script, ported, to check the round trip. */
function encode(points: [number, number][], precision = 5): string {
  const factor = 10 ** precision;
  let out = "";
  let pLat = 0;
  let pLon = 0;
  const signed = (v: number) => {
    let x = v < 0 ? ~(v << 1) : v << 1;
    while (x >= 0x20) {
      out += String.fromCharCode((0x20 | (x & 0x1f)) + 63);
      x >>= 5;
    }
    out += String.fromCharCode(x + 63);
  };
  for (const [lat, lon] of points) {
    const a = Math.floor(lat * factor + 0.5);
    const b = Math.floor(lon * factor + 0.5);
    signed(a - pLat);
    signed(b - pLon);
    pLat = a;
    pLon = b;
  }
  return out;
}

const pack = (shapes: Record<string, string>, version = 1795881433): ShapePack => ({
  version,
  published_at: "2026-11-28T15:57:00+00:00",
  generated_at: "2026-11-29T00:00:00+00:00",
  precision: 5,
  shape_count: Object.keys(shapes).length,
  point_count: 0,
  attribution: "Translink",
  shapes,
});

describe("decodePolyline", () => {
  it("reads Google's example, latitude first", () => {
    const points = decodePolyline(EXAMPLE);
    expect(points).toHaveLength(3);
    expect(points[0]).toEqual({ lat: 38.5, lon: -120.2 });
    expect(points[1]?.lat).toBeCloseTo(40.7, 5);
    expect(points[2]?.lon).toBeCloseTo(-126.453, 5);
  });

  it("round-trips Brisbane coordinates written by the packing script's algorithm", () => {
    const brisbane: [number, number][] = [
      [-27.47532, 153.0209],
      [-27.46571, 153.03566],
      [-27.46171, 153.03583],
    ];
    const back = decodePolyline(encode(brisbane));
    back.forEach((p, i) => {
      expect(p.lat).toBeCloseTo((brisbane[i] as [number, number])[0], 5);
      expect(p.lon).toBeCloseTo((brisbane[i] as [number, number])[1], 5);
    });
  });

  it("refuses a truncated polyline", () => {
    expect(() => decodePolyline("_p~iF~ps|U_")).toThrow();
  });
});

describe("resolveShape (the §3.3 version check)", () => {
  const p = pack({ F10287: EXAMPLE });

  it("snaps when the shape is present and the versions match", () => {
    const r = resolveShape(p, "F10287", 1795881433);
    expect(r.status).toBe("ok");
    expect(r.shape?.length).toBeGreaterThan(100_000);
  });

  it("does not snap when the pack's version is out of date", () => {
    expect(resolveShape(p, "F10287", 1795999999)).toEqual({ status: "outdated", shape: null });
  });

  it("does not snap when the shape is missing from the pack", () => {
    expect(resolveShape(p, "NOPE", 1795881433).status).toBe("missing_shape");
  });

  it("handles a null shape_id, a null static_version and a missing pack", () => {
    expect(resolveShape(p, null, 1795881433).status).toBe("no_shape_id");
    expect(resolveShape(p, "F10287", null).status).toBe("unverified");
    expect(resolveShape(null, "F10287", 1795881433).status).toBe("no_pack");
  });
});
