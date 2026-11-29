"""Checks a running BrisPulse deployment from the outside (M5).

    python -m brispulse.smoke https://brispulse.onrender.com

Waits for a sleeping host to wake, then checks that the process is up, the web app is
served, all three feeds turn live, the overview has data, and the security headers are
present. Prints one line per check and exits 1 if any fails.

    python -m brispulse.smoke https://brispulse.onrender.com \
        --shape-pack https://stevensu04.github.io/brispulse/shapes.json

checks only that Ride Mode's published route shape pack was built from the schedule the
site is using (Ride Mode design §3.3): its ``version`` must equal the site's static
``version_id``.
"""

import argparse
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass

import httpx2

from brispulse import __version__


@dataclass(frozen=True, slots=True)
class Check:
    name: str
    ok: bool
    detail: str


def _wait_for_health(
    client: httpx2.Client, base: str, deadline: float, sleep: Callable[[float], None]
) -> Check:
    started = time.monotonic()
    last = "no answer"
    while time.monotonic() < deadline:
        try:
            response = client.get(f"{base}/healthz")
            if response.status_code == 200 and response.json() == {"status": "ok"}:
                return Check(
                    "process up",
                    True,
                    f"/healthz answered after {time.monotonic() - started:.1f} s",
                )
            last = f"HTTP {response.status_code}"
        except (httpx2.HTTPError, ValueError) as exc:
            last = type(exc).__name__
        sleep(2.0)
    return Check("process up", False, f"/healthz not ok before the deadline ({last})")


def _wait_for_live(
    client: httpx2.Client, base: str, deadline: float, sleep: Callable[[float], None]
) -> Check:
    started = time.monotonic()
    states: dict[str, str] = {}
    while time.monotonic() < deadline:
        try:
            feeds = client.get(f"{base}/api/v1/status").json()["data"]["feeds"]
            states = {name: feed["state"] for name, feed in feeds.items()}
            if states and all(state == "live" for state in states.values()):
                return Check(
                    "feeds live",
                    True,
                    f"all {len(states)} live after {time.monotonic() - started:.1f} s",
                )
        except (httpx2.HTTPError, ValueError, KeyError, TypeError):
            pass
        sleep(3.0)
    return Check("feeds live", False, f"not all live before the deadline: {states or 'no status'}")


def run_checks(
    client: httpx2.Client,
    base: str,
    *,
    timeout_s: float = 240.0,
    sleep: Callable[[float], None] = time.sleep,
) -> list[Check]:
    base = base.rstrip("/")
    deadline = time.monotonic() + timeout_s
    checks = [_wait_for_health(client, base, deadline, sleep)]
    if not checks[0].ok:
        return checks

    page = client.get(f"{base}/")
    checks.append(
        Check(
            "web app served",
            page.status_code == 200 and 'id="root"' in page.text,
            f"HTTP {page.status_code}",
        )
    )
    headers = page.headers
    missing = [
        name
        for name in (
            "content-security-policy",
            "x-content-type-options",
            "strict-transport-security",
        )
        if name not in headers
    ]
    checks.append(
        Check(
            "security headers", not missing, "all present" if not missing else f"missing {missing}"
        )
    )

    live = _wait_for_live(client, base, deadline, sleep)
    checks.append(live)
    if live.ok:
        overview = client.get(f"{base}/api/v1/overview").json()["data"]
        vehicles = (overview or {}).get("vehicles")
        checks.append(
            Check(
                "overview has data",
                vehicles is not None,
                f"{vehicles['fresh']} vehicles reporting" if vehicles else "vehicles is null",
            )
        )
    return checks


def _wait_for_static_version(
    client: httpx2.Client, base: str, deadline: float, sleep: Callable[[float], None]
) -> int | None:
    while True:
        try:
            static = client.get(f"{base}/api/v1/status").json()["data"]["static"]
            if static is not None:
                return int(static["version_id"])
        except (httpx2.HTTPError, ValueError, KeyError, TypeError):
            pass
        if time.monotonic() >= deadline:
            return None
        sleep(3.0)


PAGES_HINT = "run the Pages workflow on main (Actions -> Pages -> Run workflow)"


def check_shape_pack(
    client: httpx2.Client,
    base: str,
    pack_url: str,
    *,
    timeout_s: float = 240.0,
    sleep: Callable[[float], None] = time.sleep,
) -> Check:
    """The published shapes.json was built from the schedule the site is using."""
    name = "shape pack current"
    deadline = time.monotonic() + timeout_s
    try:
        response = client.get(pack_url)
    except httpx2.HTTPError as exc:
        return Check(name, False, f"{pack_url} could not be fetched ({type(exc).__name__})")
    if response.status_code != 200:
        return Check(
            name,
            False,
            f"shapes.json is missing: {pack_url} answered HTTP "
            f"{response.status_code}; {PAGES_HINT}",
        )
    try:
        pack_version = response.json()["version"]
    except (ValueError, KeyError, TypeError):
        pack_version = None
    if not isinstance(pack_version, int) or isinstance(pack_version, bool):
        return Check(name, False, f"{pack_url} has no integer version; {PAGES_HINT}")
    site_version = _wait_for_static_version(client, base.rstrip("/"), deadline, sleep)
    if site_version is None:
        return Check(name, False, "the site reported no static schedule before the deadline")
    if pack_version != site_version:
        return Check(
            name,
            False,
            f"shapes.json version {pack_version} does not match the site's static_version "
            f"{site_version}: the route shape pack is out of date; {PAGES_HINT}",
        )
    return Check(name, True, f"version {pack_version} matches the site's static schedule")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m brispulse.smoke")
    parser.add_argument("base_url", help="for example https://brispulse.onrender.com")
    parser.add_argument("--timeout", type=float, default=240.0, help="seconds to wait in total")
    parser.add_argument(
        "--shape-pack",
        metavar="URL",
        help="check only that the shapes.json at URL matches the site's static schedule",
    )
    args = parser.parse_args(argv)
    headers = {"User-Agent": f"BrisPulse-smoke/{__version__}"}
    with httpx2.Client(timeout=60.0, headers=headers, follow_redirects=True) as client:
        if args.shape_pack:
            checks = [
                check_shape_pack(client, args.base_url, args.shape_pack, timeout_s=args.timeout)
            ]
        else:
            checks = run_checks(client, args.base_url, timeout_s=args.timeout)
    for check in checks:
        print(f"{'PASS' if check.ok else 'FAIL'}  {check.name}: {check.detail}")
    return 0 if all(check.ok for check in checks) else 1


if __name__ == "__main__":
    sys.exit(main())
