"""Spike S1, end to end: cold start of the real image on Render's free-plan limits.

Starts the production image (built from ``main`` and from this branch) with
``--cpus=0.1 --memory=512m`` and no database, so it runs live-only exactly as on Render,
and times each cold start from ``docker run`` to:

- ``http``: ``/healthz`` answers;
- ``schedule``: the log line "loaded schedule from TransLink";
- ``live``: ``/api/v1/status`` reports every feed with a successful fetch.

It then reads the container's memory (``docker stats``) once the feeds are live.

So that the 47 MB download does not add network noise, a small local server stands in
for TransLink: it serves the schedule zip from disk with the real file's ETag and
Last-Modified, and passes the three real-time feed requests through to TransLink.

    python spikes/s1/e2e.py --zip spikes/s1/data/SEQ_GTFS.zip \\
        --headers spikes/s1/data/headers.txt --runs 3 \\
        --image baseline=brispulse:s1-main --image shapes=brispulse:s1
"""

from __future__ import annotations

import argparse
import http.server
import json
import statistics
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from contextlib import suppress
from pathlib import Path
from typing import Any

TRANSLINK = "https://gtfsrt.api.translink.com.au"
STATIC_PATH = "/GTFS/SEQ_GTFS.zip"
LOADED_LINE = "loaded schedule from TransLink"


def make_server(zip_path: Path, headers: dict[str, str], port: int) -> http.server.HTTPServer:
    body_size = zip_path.stat().st_size

    class Handler(http.server.BaseHTTPRequestHandler):
        def _static(self, with_body: bool) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Length", str(body_size))
            for name in ("ETag", "Last-Modified"):
                if name.lower() in headers:
                    self.send_header(name, headers[name.lower()])
            self.end_headers()
            if with_body:
                with zip_path.open("rb") as handle, suppress(OSError):
                    while chunk := handle.read(1 << 20):
                        self.wfile.write(chunk)

        def _proxy(self) -> None:
            request = urllib.request.Request(TRANSLINK + self.path, headers={"User-Agent": "s1"})
            try:
                with urllib.request.urlopen(request, timeout=20) as upstream:
                    data = upstream.read()
                    status = upstream.status
            except urllib.error.HTTPError as error:
                data, status = b"", error.code
            except OSError:
                data, status = b"", 502
            # The service may have given up waiting (its timeout is 10 s); that is fine.
            with suppress(OSError):
                self.send_response(status)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        def do_HEAD(self) -> None:
            if self.path == STATIC_PATH:
                self._static(with_body=False)
            else:
                self.send_error(404)

        def do_GET(self) -> None:
            if self.path == STATIC_PATH:
                self._static(with_body=True)
            elif self.path.startswith("/api/realtime/"):
                self._proxy()
            else:
                self.send_error(404)

        def log_message(self, *args: Any) -> None:
            pass

    return http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)


def read_headers(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in path.read_text().splitlines():
        name, sep, value = line.partition(":")
        if sep:
            out[name.strip().lower()] = value.strip()
    return out


def get_json(url: str) -> Any:
    try:
        with urllib.request.urlopen(url, timeout=5) as response:
            return json.loads(response.read())
    except (OSError, ValueError):
        return None


def all_feeds_live(status: Any) -> bool:
    """True once every feed in /api/v1/status has a successful fetch."""
    if not isinstance(status, dict):
        return False
    feeds = status.get("feeds") or status.get("data", {}).get("feeds")
    if not feeds:
        return False
    items = feeds.values() if isinstance(feeds, dict) else feeds
    return all(isinstance(f, dict) and f.get("fetched_at") for f in items)


def mem_mib(container: str) -> float:
    out = (
        subprocess.run(
            ["docker", "stats", "--no-stream", "--format", "{{.MemUsage}}", container],
            capture_output=True,
            text=True,
            check=True,
        )
        .stdout.split("/")[0]
        .strip()
    )
    number = float(out.rstrip("KMGiB"))
    unit = out[len(out.rstrip("KMGiB")) :]
    return number * {"KiB": 1 / 1024, "MiB": 1.0, "GiB": 1024.0}[unit]


def one_run(image: str, upstream_port: int, host_port: int, timeout: float) -> dict[str, Any]:
    name = f"s1-e2e-{int(time.time() * 1000)}"
    t0 = time.perf_counter()
    subprocess.run(
        [
            "docker", "run", "-d", "--rm", "--name", name,
            "--cpus=0.1", "--memory=512m",
            "-p", f"{host_port}:8000",
            "-e", f"BRISPULSE_TRANSLINK_BASE_URL=http://host.docker.internal:{upstream_port}",
            "--add-host", "host.docker.internal:host-gateway",
            image,
        ],
        check=True,
        capture_output=True,
    )  # fmt: skip
    marks: dict[str, float | None] = {"http": None, "schedule": None, "live": None}
    base = f"http://127.0.0.1:{host_port}"
    try:
        while time.perf_counter() - t0 < timeout and marks["live"] is None:
            now = time.perf_counter() - t0
            if marks["http"] is None and get_json(base + "/healthz") is not None:
                marks["http"] = now
            if marks["schedule"] is None:
                logs = subprocess.run(
                    ["docker", "logs", name],
                    check=False,
                    capture_output=True,
                    text=True,
                )
                if LOADED_LINE in logs.stdout + logs.stderr:
                    marks["schedule"] = now
            if marks["schedule"] is not None and all_feeds_live(get_json(base + "/api/v1/status")):
                marks["live"] = now
            time.sleep(0.25)
        # Let the first polls settle, then read memory twice and keep the larger.
        time.sleep(10)
        memory = max(mem_mib(name), mem_mib(name))
        status = get_json(base + "/api/v1/status")
    finally:
        subprocess.run(["docker", "rm", "-f", name], check=False, capture_output=True)
    return {"image": image, **{f"{k}_s": v for k, v in marks.items()}, "mem_mib": memory,
            "status_sample": status}  # fmt: skip


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--zip", type=Path, required=True)
    parser.add_argument("--headers", type=Path, required=True, help="saved curl -D output")
    parser.add_argument("--image", action="append", required=True, help="variant=image")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--port", type=int, default=18080, help="stand-in TransLink port")
    parser.add_argument("--timeout", type=float, default=300.0)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()

    images = dict(item.split("=", 1) for item in args.image)
    server = make_server(args.zip, read_headers(args.headers), args.port)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    results: list[dict[str, Any]] = []
    try:
        for i in range(args.runs):
            # Rotate the order so drift does not favour one image.
            items = list(images.items())
            order = items[i % len(items) :] + items[: i % len(items)]
            for variant, image in order:
                r = one_run(image, args.port, 18000, args.timeout)
                r.update(variant=variant, run=i + 1)
                if r["http_s"] is not None and r["schedule_s"] is not None:
                    # The schedule step alone, without the noisy interpreter start-up.
                    r["schedule_after_http_s"] = r["schedule_s"] - r["http_s"]
                results.append(r)
                print(
                    f"run {i + 1} {variant:8s} http {r['http_s']}  schedule {r['schedule_s']}  "
                    f"live {r['live_s']}  mem {r['mem_mib']:.1f} MiB",
                    file=sys.stderr,
                    flush=True,
                )
    finally:
        server.shutdown()
        server.server_close()

    keys = ("http_s", "schedule_s", "schedule_after_http_s", "live_s", "mem_mib")
    median = {
        v: {
            k: statistics.median(
                x[k] for x in results if x["variant"] == v and x.get(k) is not None
            )
            for k in keys
        }
        for v in images
    }
    summary: dict[str, Any] = {"median": median}
    if "baseline" in images:
        summary["delta"] = {
            f"{v}_minus_baseline": {k: median[v][k] - median["baseline"][k] for k in keys}
            for v in images
            if v != "baseline"
        }
    print(json.dumps(summary, indent=2))
    if args.out:
        for r in results:
            r.pop("status_sample", None)
        args.out.write_text(json.dumps({"results": results, "summary": summary}, indent=2) + "\n")


if __name__ == "__main__":
    main()
