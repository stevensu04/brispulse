"""The deployment smoke check, against a scripted server."""

import httpx2

from brispulse.smoke import check_shape_pack, run_checks

PAGE = '<!doctype html><div id="root"></div>'
HEADERS = {
    "content-security-policy": "default-src 'self'",
    "x-content-type-options": "nosniff",
    "strict-transport-security": "max-age=31536000",
}


def status(state: str) -> dict:  # type: ignore[type-arg]
    return {
        "data": {
            "feeds": {
                name: {"state": state} for name in ("vehicle_positions", "trip_updates", "alerts")
            }
        }
    }


class Server:
    """Answers like a deployment that wakes up after some requests."""

    def __init__(
        self, *, asleep_for: int = 0, live_after: int = 0, headers: dict[str, str] | None = None
    ) -> None:
        self.asleep_for = asleep_for
        self.live_after = live_after
        self.headers = HEADERS if headers is None else headers
        self.calls: dict[str, int] = {}

    def client(self) -> httpx2.Client:
        def handle(request: httpx2.Request) -> httpx2.Response:
            path = request.url.path
            self.calls[path] = self.calls.get(path, 0) + 1
            if path == "/healthz":
                if self.calls[path] <= self.asleep_for:
                    return httpx2.Response(502)
                return httpx2.Response(200, json={"status": "ok"})
            if path == "/":
                return httpx2.Response(200, text=PAGE, headers=self.headers)
            if path == "/api/v1/status":
                live = self.calls[path] > self.live_after
                return httpx2.Response(200, json=status("live" if live else "unavailable"))
            if path == "/api/v1/overview":
                return httpx2.Response(200, json={"data": {"vehicles": {"fresh": 1234}}})
            return httpx2.Response(404)

        return httpx2.Client(transport=httpx2.MockTransport(handle))


def results(server: Server, timeout_s: float = 60.0) -> dict[str, tuple[bool, str]]:
    checks = run_checks(
        server.client(), "https://example.test/", timeout_s=timeout_s, sleep=lambda s: None
    )
    return {check.name: (check.ok, check.detail) for check in checks}


def test_a_healthy_deployment_passes_every_check() -> None:
    found = results(Server())

    assert {name: ok for name, (ok, _) in found.items()} == {
        "process up": True,
        "web app served": True,
        "security headers": True,
        "feeds live": True,
        "overview has data": True,
    }
    assert found["overview has data"][1] == "1234 vehicles reporting"


def test_it_waits_for_a_sleeping_host_and_for_the_feeds() -> None:
    server = Server(asleep_for=5, live_after=3)

    found = results(server)

    assert all(ok for ok, _ in found.values())
    assert server.calls["/healthz"] == 6
    assert server.calls["/api/v1/status"] == 4


def test_a_host_that_never_wakes_fails_and_stops_there() -> None:
    server = Server(asleep_for=10_000)

    found = results(server, timeout_s=0.05)

    assert list(found) == ["process up"]
    assert found["process up"][0] is False


def test_missing_security_headers_are_reported() -> None:
    found = results(Server(headers={"x-content-type-options": "nosniff"}))

    ok, detail = found["security headers"]
    assert ok is False
    assert "content-security-policy" in detail and "strict-transport-security" in detail


def test_feeds_that_never_turn_live_fail() -> None:
    found = results(Server(live_after=10_000), timeout_s=0.05)

    assert found["feeds live"][0] is False
    assert "overview has data" not in found


# --- Ride Mode shape pack version (design §3.3) -----------------------------------------

PACK_URL = "https://pages.example.test/brispulse/shapes.json"


def pack_server(
    *,
    pack: httpx2.Response | None = None,
    static: dict | None = {"version_id": 1795881433},  # type: ignore[type-arg]  # noqa: B006
    static_after: int = 0,
) -> tuple[httpx2.Client, dict[str, int]]:
    calls: dict[str, int] = {}

    def handle(request: httpx2.Request) -> httpx2.Response:
        key = f"{request.url.host}{request.url.path}"
        calls[key] = calls.get(key, 0) + 1
        if request.url.host == "pages.example.test":
            return pack or httpx2.Response(200, json={"version": 1795881433, "shapes": {}})
        if request.url.path == "/api/v1/status":
            loaded = calls[key] > static_after
            return httpx2.Response(200, json={"data": {"static": static if loaded else None}})
        return httpx2.Response(404)

    return httpx2.Client(transport=httpx2.MockTransport(handle)), calls


def pack_check(client: httpx2.Client, timeout_s: float = 60.0) -> tuple[bool, str]:
    check = check_shape_pack(
        client, "https://example.test/", PACK_URL, timeout_s=timeout_s, sleep=lambda s: None
    )
    assert check.name == "shape pack current"
    return check.ok, check.detail


def test_a_current_shape_pack_passes() -> None:
    client, _ = pack_server()

    assert pack_check(client) == (True, "version 1795881433 matches the site's static schedule")


def test_it_waits_for_the_schedule_to_load_on_a_waking_host() -> None:
    client, calls = pack_server(static_after=3)

    assert pack_check(client)[0] is True
    assert calls["example.test/api/v1/status"] == 4


def test_an_outdated_shape_pack_fails_with_what_to_do() -> None:
    client, _ = pack_server(pack=httpx2.Response(200, json={"version": 1794000000}))

    ok, detail = pack_check(client)

    assert ok is False
    assert detail.startswith(
        "shapes.json version 1794000000 does not match the site's static_version 1795881433"
    )
    assert "run the Pages workflow on main" in detail


def test_a_missing_shape_pack_fails() -> None:
    client, _ = pack_server(pack=httpx2.Response(404))

    ok, detail = pack_check(client)

    assert ok is False
    assert detail.startswith(f"shapes.json is missing: {PACK_URL} answered HTTP 404")


def test_a_shape_pack_without_a_version_fails() -> None:
    bodies: list[object] = [{"shapes": {}}, {"version": "1795881433"}, {"version": True}, []]
    for body in bodies:
        client, _ = pack_server(pack=httpx2.Response(200, json=body))

        assert pack_check(client) == (
            False,
            f"{PACK_URL} has no integer version; "
            "run the Pages workflow on main (Actions -> Pages -> Run workflow)",
        )


def test_a_site_that_never_loads_its_schedule_fails() -> None:
    client, calls = pack_server(static=None)

    # A deadline of zero still asks once.
    assert pack_check(client, timeout_s=0.0) == (
        False,
        "the site reported no static schedule before the deadline",
    )
    assert calls["example.test/api/v1/status"] == 1
