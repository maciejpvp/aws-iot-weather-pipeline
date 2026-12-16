"""Exercise the built dashboard and Python map handlers without a running server."""
import json
import math
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "bin/site"
EMULATOR = "https://127.0.0.1:8443"
LINK = EMULATOR + "/#token=test-viewer"
sys.path.insert(0, str(ROOT / "cmd/lambda"))
with patch.dict(os.environ, TABLE="browser-test"), patch.dict(sys.modules, boto3=Mock()):
    import aggregate
    import api
    import ingest
    import storage


def prepare_fleet():
    """Replay one real simulator sweep at minute intervals in the DynamoDB mock."""
    fleet = subprocess.check_output(["go", "run", "./cmd/weather-sim", "-fleet", "-once"], cwd=ROOT)
    now = storage.now_ms()
    snapshot = storage.utc(now)

    def readings():
        for row in fleet.splitlines():
            item = ingest.observation(json.loads(row), now)
            # Align the measurement and page clocks for replay.
            yield dict(json.loads(item["body"]["S"]), timestamp=snapshot)

    pages = {
        (row["pk"]["S"], row["sk"]["S"].split("#")[1]): row["body"]["S"]
        for row in aggregate.pages(now, readings())
    }
    overview = json.loads(pages["MAP#", "0"])
    assert sum(p["current"]["count"] for p in overview["points"]) == 15000
    stamps = [now - i * 60000 for i in reversed(range(60))]
    storage.DB.get_item.return_value = {"Item": {"frames": {"S": json.dumps(stamps)}}}

    def batch_get_item(RequestItems):
        rows = []
        for key in RequestItems[storage.TABLE]["Keys"]:
            ms, number = key["sk"]["S"].split("#")
            body = pages.get((key["pk"]["S"], number))
            if body:
                stamp = storage.utc(int(ms))
                rows.append({**key, "body": {"S": body.replace(snapshot, stamp)}})
        return {"Responses": {storage.TABLE: rows}}

    storage.DB.batch_get_item.side_effect = batch_get_item


def history(parent=""):
    return api.history(parent, 0, 0)


def dashboard(page, errors, aws=False):
    """Serve the build inside Playwright. Only the test browser sees these responses."""
    origin = "https://weather.test" if aws else EMULATOR
    issuer = "https://issuer.test/pool" if aws else EMULATOR + "/pool"
    if aws:
        # Seed an already signed-in viewer for the hosted Cognito path.
        page.add_init_script("""sessionStorage.setItem("oidc.user:https://issuer.test/pool:client",
            JSON.stringify({access_token: "test-viewer", expires_at: Date.now()/1000 + 3600}))""")

    def respond(route):
        request = route.request
        url = urlsplit(request.url)
        if aws and url.hostname == "tiles.openfreemap.org":
            assert "authorization" not in request.headers and "x-weather-token" not in request.headers
            if url.path == "/planet":
                return route.fulfill(json={"tiles": ["https://tiles.openfreemap.org/{z}/{x}/{y}.pbf"]})
            return route.fulfill(status=204)
        if request.url.startswith(origin + "/"):
            if url.path == "/":
                return route.fulfill(path=SITE / "index.html")
            if url.path.startswith("/assets/") and ".." not in url.path:
                return route.fulfill(path=SITE / url.path.lstrip("/"))
            if url.path == "/api/config":
                with patch.dict(os.environ, CLIENT_ID="client", ISSUER=issuer, DOMAIN="https://login.test"):
                    config = api.handler({"routeKey": "GET /api/config"}, None)
                return route.fulfill(json=json.loads(config["body"]))
            if url.path == "/api/map":
                header = "authorization" if aws else "x-weather-token"
                assert request.headers.get(header) == "Bearer test-viewer"
                result = api.handler({
                    "routeKey": "GET /api/map",
                    "requestContext": {"authorizer": {"jwt": {"scope": "test"}}},
                    "queryStringParameters": {k: v[0] for k, v in parse_qs(url.query).items()},
                }, None)
                return route.fulfill(status=result["statusCode"], body=result["body"], headers=result["headers"])
        errors.append(request.url)
        route.abort()

    page.route("**/*", respond)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if "WebGL: INVALID" in msg.text else None)


def verify(browser, width, height, output):
    page = browser.new_page(
        viewport={"width": width, "height": height},
        has_touch=width < 800,
        color_scheme="light",
        reduced_motion="reduce",
    )
    page.set_default_timeout(20000)
    errors, requests, held = [], [], []

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def intercept(route):
        query = parse_qs(urlsplit(route.request.url).query)
        parent = query.get("parent", [""])[0]
        hold = not requests or (parent == "@PL/warsaw" and not any(p == parent for p, _ in requests))
        requests.append((parent, query.get("after")))
        if hold:
            held.append(route)
        else:
            route.fallback()

    dashboard(page, errors)
    page.route("**/api/map?*", intercept)
    page.goto(LINK, wait_until="domcontentloaded")
    view = page.locator(".map-view")
    page.locator(".loading-map").wait_for()
    page.locator("aside[aria-busy=true]").wait_for()
    page.wait_for_timeout(200)
    held.pop().fallback()
    slider = page.get_by_role("slider", name="Oś czasu")
    slider.wait_for()
    expect(view.locator("canvas")).to_have_count(2, timeout=15000)
    page.wait_for_function('Number(document.querySelector(".map-view").dataset.tiles)>0')
    assert 57 <= int(slider.get_attribute("max")) <= 59
    assert page.url == EMULATOR + "/"
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    expect(button("Cząsteczki wiatru")).to_have_attribute("aria-pressed", "false")
    page.wait_for_timeout(1200)
    page.screenshot(path=output / f"map-{width}.png", full_page=True)
    locations = page.locator("aside select")
    expect(locations).to_have_value("@PL")
    expect(page.locator("header")).not_to_contain_text("Symulacja")
    expect(page.locator("header")).not_to_contain_text("Stacje")
    assert locations.locator("option").count() == 58
    button("EN").click()
    expect(page.locator("html")).to_have_attribute("lang", "en")
    expect(page.locator("h1")).to_have_text("Poland")
    expect(page.locator(".reading .numeric span").first).to_contain_text(".")
    button("Dark theme").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    expect(button("Show cities")).to_be_visible()
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    page.wait_for_timeout(450)
    page.screenshot(path=output / f"dark-{width}.png", full_page=True)
    page.reload(wait_until="domcontentloaded")
    expect(button("Light theme")).to_be_visible()
    expect(page.locator("h1")).to_have_text("Poland")
    button("Light theme").click()
    button("PL").click()
    expect(page.locator("h1")).to_have_text("Polska")
    expect(page.locator(".reading .numeric span").first).to_contain_text(",")
    page.wait_for_timeout(900)
    if width < 800:
        sheet = page.locator(".sheet-toggle")
        sheet.click()
        expect(sheet).to_have_attribute("aria-expanded", "false")
        expect(locations).to_be_hidden()
        sheet.click()
        expect(locations).to_be_visible()
    if width > 800:
        # A polygon is clickable away from its marker. Hover never selects.
        snapshot = history()[-1]
        coords = {p["name"]: p["current"] for p in snapshot["points"]}
        box = view.bounding_box()
        size = 512 * 2 ** float(view.get_attribute("data-zoom"))

        def merc(lat):
            return math.asinh(math.tan(math.radians(lat))) / (2 * math.pi)

        def position(lon, lat):
            return (box["x"] + box["width"] / 2 + size * (lon - 16.5) / 360,
                    box["y"] + box["height"] / 2 + size * (merc(55.3) - merc(lat)))

        page.mouse.move(*position(3, 45))
        expect(view).to_have_attribute("data-hovered", "@FR")
        expect(locations).to_have_value("@PL")
        page.mouse.click(*position(3, 45))
        expect(locations).to_have_value("@FR")

        # Overlapping hit areas in Central Europe must not steal clicks.
        for code in ("@AT", "@CZ", "@PL", "@SK", "@PL", "@IS"):
            xy = position(coords[code]["lon"], coords[code]["lat"])
            page.mouse.move(*xy)
            expect(view).to_have_attribute("data-hovered", code)
            page.mouse.click(*xy)
            expect(locations).to_have_value(code)
    button("Pokaż miasta").wait_for()
    for name in ("Stacje IoT", "Kolory warstwy", "Cząsteczki wiatru"):
        toggle = button(name)
        initial = toggle.get_attribute("aria-pressed")
        toggle.click()
        expect(toggle).not_to_have_attribute("aria-pressed", initial)
        toggle.click()
    slider.press("Home")
    expect(slider).to_have_value("0")
    button("Odtwórz historię").click()
    page.wait_for_function('document.querySelector("input[type=range]").valueAsNumber > 0')
    button("Zatrzymaj").click()
    page.get_by_label("Zakres historii").select_option("15")
    expect(slider).to_have_attribute("max", "14")
    slider.press("ArrowLeft")
    expect(slider).to_have_value("13")
    for layer in ("Wiatr", "Zmiana", "Opady", "Temperatura"):
        button(layer).click()
        expect(button(layer)).to_have_attribute("aria-pressed", "true")
    assert not any(p for p, _ in requests), requests
    button("Świat").click()
    page.wait_for_function('Number(document.querySelector(".map-view").dataset.zoom)<2')
    page.wait_for_timeout(200)
    page.locator(".loading-map").wait_for(state="hidden")
    page.screenshot(path=output / f"world-{width}.png", full_page=True)
    button("Europa").click()
    locations.select_option("@DE")
    button("Pokaż miasta").click()
    locations.select_option("berlin")
    button("Pokaż dzielnice").click()
    locations.select_option("Sektor 1")
    button("EN").click()
    expect(page.locator("h1")).to_have_text("Sector 1")
    button("Show streets").click()
    locations.select_option("Ulica 1")
    expect(page.locator("h1")).to_have_text("Street 1")
    button("PL").click()
    expect(page.locator("h1")).to_have_text("Ulica 1")
    button("Pokaż stacje").click()
    page.locator("h1").get_by_text("eu-de-berlin-", exact=False).wait_for()
    assert any(p == "@DE/berlin/Sektor 1/Ulica 1" for p, _ in requests), requests
    page.screenshot(path=output / f"berlin-{width}.png", full_page=True)
    button("Cała Polska").click()
    locations.select_option("warsaw")
    page.wait_for_timeout(700)
    zoom = float(view.get_attribute("data-zoom"))
    box = view.bounding_box()
    x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    if width > 800:
        # Hovering Warsaw must not select it or obscure the Brest marker.
        def city(code, name):
            data = history(code)[-1]
            return next(p["current"] for p in data["points"] if p["name"] == name)

        warsaw, brest = city("@PL", "warsaw"), city("@BY", "brest")
        scale = 512 * 2 ** zoom
        page.mouse.click(x + scale * (brest["lon"] - warsaw["lon"]) / 360,
                         y + scale * (merc(warsaw["lat"]) - merc(brest["lat"])))
        expect(view).to_have_attribute("data-selected", "@BY/brest")
        page.mouse.move(x, y)
        expect(view).to_have_attribute("data-hovered", "@PL/warsaw")
        expect(view).to_have_attribute("data-selected", "@BY/brest")
        page.screenshot(path=output / "city-hover.png")
        page.mouse.click(x, y)
        expect(view).to_have_attribute("data-selected", "@PL/warsaw")
        # The caption moves above the boundary and keeps its hit area.
        for expected in ("6.15", "7.15"):
            button("Przybliż").click()
            expect(view).to_have_attribute("data-zoom", expected)
        page.mouse.move(x, y - 69)
        expect(view).to_have_attribute("data-hovered", "@PL/warsaw")
        page.screenshot(path=output / "city-boundary.png")
        for expected in ("6.15", "5.15"):
            button("Oddal").click()
            expect(view).to_have_attribute("data-zoom", expected)
        page.mouse.move(x, y)
        page.mouse.wheel(0, -120)
        page.wait_for_function('z=>Number(document.querySelector(".map-view").dataset.zoom)>z', arg=zoom)
        page.mouse.wheel(0, 120)
        page.wait_for_timeout(500)
        lon = float(view.get_attribute("data-lon"))
        page.mouse.move(x - 100, y)
        page.mouse.down()
        page.mouse.move(x - 55, y, steps=6)
        page.mouse.up()
        page.wait_for_function('x=>Number(document.querySelector(".map-view").dataset.lon)<x', arg=lon)
    else:
        client = page.context.new_cdp_session(page)
        for kind, gap in [("touchStart",35), ("touchMove",60), ("touchMove",85), ("touchEnd",0)]:
            fingers = [{"id":i, "x":x+dx, "y":y} for i,dx in enumerate([-gap,gap])] if gap else []
            client.send("Input.dispatchTouchEvent", {"type":kind, "touchPoints":fingers})
        page.wait_for_function('z=>Number(document.querySelector(".map-view").dataset.zoom)>z', arg=zoom)
    page.locator("aside select").select_option("warsaw")
    button("Pokaż dzielnice").click()
    page.locator("aside[aria-busy=true]").wait_for()
    page.wait_for_timeout(300)
    assert held, requests
    held.pop().fallback()
    button("Pokaż ulice").wait_for()
    page.locator("aside select").select_option("Śródmieście")
    page.wait_for_timeout(550)
    page.screenshot(path=output / f"districts-{width}.png", full_page=True)
    button("Pokaż ulice").click()
    button("Pokaż stacje").wait_for()
    page.locator("aside select").select_option("Marszałkowska")
    page.wait_for_timeout(500)
    button("Pokaż stacje").click()
    page.locator("h1").get_by_text("pl-", exact=False).wait_for()
    expect(slider).to_have_value("13")
    page.locator(".loading-map").wait_for(state="hidden")
    page.screenshot(path=output / f"stations-{width}.png", full_page=True)
    assert any(p == "@PL/warsaw/Śródmieście/Marszałkowska" for p, _ in requests), requests
    page.wait_for_timeout(300)
    button("Cała Polska").click()
    button("Na żywo").click()
    expect(slider).to_have_value("14")
    with page.expect_request("**/api/map?*after=*"):
        button("Odśwież").click()
    assert not errors, errors
    print(width, "OK", len(requests), "map requests", flush=True)
    page.close()


def verify_refresh(browser):
    """Deliver the last sample separately while the user is in history."""
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    errors = []
    frames = history()[-16:]
    replies = iter([[], frames[:-1], [frames[-1]], None, []])

    def respond(route):
        body = next(replies, [])
        if body is None:
            route.fulfill(status=503)
        else:
            route.fulfill(json=body)

    dashboard(page, errors)
    page.route("**/api/map?*", respond)
    page.goto(LINK, wait_until="domcontentloaded")
    refresh = page.get_by_role("button", name="Odśwież")
    timeline = page.get_by_role("slider", name="Oś czasu")
    page.get_by_text("Brak dostępnych pomiarów.").wait_for()
    expect(timeline).to_be_disabled()
    refresh.click()
    expect(timeline).to_have_attribute("max", "14")
    page.get_by_label("Zakres historii").select_option("15")
    chart = page.get_by_role("slider", name="Temperatura w czasie")
    chart.press("Home")
    expect(timeline).to_have_value("0")
    stamp = timeline.get_attribute("aria-valuetext")
    end = page.locator(".latest").inner_text()
    page.evaluate("""() => {
        window.fixed = ['aside', '.series svg', '.timeline', '.map-view canvas'].map(
            selector => [selector, document.querySelector(selector)]
        );
    }""")
    camera = page.locator(".map-view").get_attribute("data-lon")
    refresh.click()
    expect(page.locator(".latest")).not_to_have_text(end)
    expect(timeline).to_have_value("0")
    expect(timeline).to_have_attribute("aria-valuetext", stamp)
    assert page.locator(".map-view").get_attribute("data-lon") == camera
    page.get_by_role("button", name="Na żywo").click()
    expect(timeline).to_have_value("14")
    refresh.click()
    page.get_by_text("Brak połączenia z serwerem pomiarów.").wait_for()
    expect(page.locator("aside select")).to_have_value("@PL")
    refresh.click()
    expect(page.locator(".notice")).to_be_hidden()
    assert page.evaluate("fixed.every(([selector, node]) => document.querySelector(selector) === node)")
    page.emulate_media(reduced_motion="reduce")
    wind = page.get_by_role("button", name="Cząsteczki wiatru")
    expect(wind).to_have_attribute("aria-pressed", "false")
    assert not errors, errors
    print("Refresh, history, empty state and recovery OK")
    page.close()


def verify_history_revisit(browser):
    """Revisit a cached country after two updates arrived at overview zoom."""
    page = browser.new_page(viewport={"width": 1280, "height": 800}, reduced_motion="reduce")
    errors = []
    dashboard(page, errors)
    root = history()[-5:]
    cities = history("@PL")
    by_time = {frame["at"]: frame for frame in cities}
    for frame in root:
        frame["points"] = [p for p in frame["points"] if p["name"] == "@PL"]
    available = 2

    def respond(route):
        query = parse_qs(urlsplit(route.request.url).query)
        after = int(query.get("after", ["0"])[0])
        frames = [f for f in root[:available]
                  if storage.epoch_ms(storage.instant(f["at"])) > after]
        if query.get("parent") == ["@PL"]:
            frames = [by_time[f["at"]] for f in frames]
        route.fulfill(json=frames)

    page.route("**/api/map?*", respond)
    page.goto(LINK, wait_until="domcontentloaded")
    show_cities = page.get_by_role("button", name="Pokaż miasta")
    show_districts = page.get_by_role("button", name="Pokaż dzielnice")
    slider = page.get_by_role("slider", name="Oś czasu")
    show_cities.click()
    expect(show_districts).to_be_visible()
    page.get_by_role("button", name="Europa").click()
    expect(show_cities).to_be_visible()
    available = 4
    page.get_by_role("button", name="Odśwież").click()
    expect(slider).to_have_attribute("max", "3")
    slider.press("ArrowLeft")
    stamp = slider.get_attribute("aria-valuetext")
    available = 5
    show_cities.click()
    expect(show_districts).to_be_visible()
    expect(slider).to_have_value("2")
    expect(slider).to_have_attribute("aria-valuetext", stamp)
    expect(slider).to_have_attribute("max", "3")
    slider.press("Home")
    expect(slider).to_have_value("0")
    expect(show_districts).to_be_visible()
    assert not errors, errors
    print("Revisited cities at the pinned time and start of history OK")
    page.close()


def verify_legacy_gauges(browser):
    """Simulate older gauges without rainfall."""
    page = browser.new_page(viewport={"width": 900, "height": 720})
    errors = []
    dashboard(page, errors)

    def legacy(route):
        frames = history()
        for frame in frames:
            for point in frame["points"]:
                point["current"].pop("rain", None)
                point["current"].pop("gauges", None)
        route.fulfill(json=frames)

    page.route("**/api/map?*", legacy)
    page.goto(LINK, wait_until="domcontentloaded")
    page.get_by_text("Brak pomiaru", exact=True).wait_for()
    page.get_by_role("button", name="Opady", exact=True).click()
    expect(page.get_by_role("button", name="Cząsteczki wiatru")).to_have_attribute("aria-pressed", "true")
    page.get_by_role("button", name="Świat", exact=True).click()
    page.wait_for_function('Number(document.querySelector(".map-view").dataset.zoom)<2')
    page.wait_for_timeout(300)
    assert not errors, errors
    print("Legacy rain gauges OK")
    page.close()


def verify_aws_session(browser):
    page = browser.new_page()
    errors = []
    dashboard(page, errors, aws=True)
    page.goto("https://weather.test/", wait_until="domcontentloaded")
    expect(page.get_by_role("button", name="Wyloguj")).to_be_visible()
    expect(page.locator("aside select")).to_have_value("@PL")
    assert not errors, errors
    print("AWS signed-in session and map authorization header OK")
    page.close()


if __name__ == "__main__":
    prepare_fleet()
    with sync_playwright() as runner:
        chromium = runner.chromium.launch(
            executable_path=sys.argv[2] if len(sys.argv) > 2 else None,
            args=["--enable-unsafe-swiftshader"],
        )
        for size in [(1440, 900), (390, 844)]:
            verify(chromium, *size, Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp"))
        verify_legacy_gauges(chromium)
        verify_refresh(chromium)
        verify_history_revisit(chromium)
        verify_aws_session(chromium)
        chromium.close()
