"""Browser regression test for the standalone MapLibre and deck.gl dashboard."""
import math
import os
from pathlib import Path
import sys
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright, expect


def verify(browser, width, height, output):
    page = browser.new_page(
        viewport={"width": width, "height": height},
        has_touch=width < 800,
        reduced_motion="reduce",
    )
    page.set_default_timeout(20000)
    errors, requests, tiles, held = [], [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if "WebGL: INVALID" in msg.text else None)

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
            route.continue_()

    def record(request):
        if "/api/field?" in request.url:
            q = parse_qs(urlsplit(request.url).query)
            tiles.append(tuple(int(q[k][0]) for k in ("z", "x", "y", "at")))

    page.on("request", record)
    page.route("**/api/map?*", intercept)
    page.goto(os.getenv("MAP_URL", "http://127.0.0.1:3000"), wait_until="domcontentloaded")
    view = page.locator(".map-view")
    page.locator(".loading-map").wait_for()
    page.locator("aside[aria-busy=true]").wait_for()
    page.wait_for_timeout(200)
    held.pop().continue_()
    slider = page.get_by_role("slider", name="Oś czasu")
    slider.wait_for()
    expect(view.locator("canvas")).to_have_count(2, timeout=15000)
    page.wait_for_function('Number(document.querySelector(".map-view").dataset.tiles)>0')
    assert 57 <= int(slider.get_attribute("max")) <= 59
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    expect(button("Cząsteczki wiatru")).to_have_attribute("aria-pressed", "false")
    page.wait_for_timeout(1200)
    page.screenshot(path=output / f"map-{width}.png", full_page=True)
    locations = page.locator("aside select")
    expect(locations).to_have_value("@PL")
    assert locations.locator("option").count() == 58
    if width > 800:
        # Pick the isolated Iceland marker through deck.gl on the Europe view.
        snapshot = page.request.get(os.getenv("MAP_URL", "http://127.0.0.1:3000") + "/api/map").json()
        island = next(p["current"] for p in snapshot["points"] if p["name"] == "@IS")
        box = view.bounding_box()
        size = 512 * 2 ** float(view.get_attribute("data-zoom"))

        def merc(lat):
            return math.asinh(math.tan(math.radians(lat))) / (2 * math.pi)

        x = box["x"] + box["width"] / 2 + size * (island["lon"] - 16.5) / 360
        y = box["y"] + box["height"] / 2 + size * (merc(55.3) - merc(island["lat"]))
        page.mouse.click(x, y)
        expect(locations).to_have_value("@IS")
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
    assert len(set(t for _, _, _, t in tiles)) >= 2
    button("Świat").click()
    page.wait_for_function('Number(document.querySelector(".map-view").dataset.zoom)<2')
    page.wait_for_timeout(200)
    page.locator(".loading-map").wait_for(state="hidden")
    assert any(z == 0 for z, *_ in tiles), tiles
    page.screenshot(path=output / f"world-{width}.png", full_page=True)
    button("Europa").click()
    locations.select_option("@DE")
    button("Pokaż miasta").click()
    locations.select_option("berlin")
    button("Pokaż dzielnice").click()
    locations.select_option("Sektor 1")
    button("Pokaż ulice").click()
    locations.select_option("Ulica 1")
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
    held.pop().continue_()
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
    assert any(z >= 14 for z, *_ in tiles)
    assert all(0 <= x < 2**z and 0 <= y < 2**z for z,x,y,_ in tiles)
    button("Cała Polska").click()
    button("Na żywo").click()
    expect(slider).to_have_value("14")
    with page.expect_request("**/api/map?*after=*"):
        button("Odśwież").click()
    assert not errors, errors
    print(width, "OK", len(requests), "map pages,", len(tiles), "tiles", flush=True)
    page.close()


def verify_sensors_only(browser):
    """Use the sensor-only configuration and simulate older gauges without rainfall."""
    page = browser.new_page(viewport={"width": 900, "height": 720})
    fields, errors = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if "WebGL: INVALID" in msg.text else None)
    page.on("request", lambda r: fields.append(r.url) if "/api/field?" in r.url else None)
    page.route("**/api/config", lambda route: route.fulfill(json={"simulation": True, "globalModel": False}))

    def legacy(route):
        frames = route.fetch().json()
        for frame in frames:
            for point in frame["points"]:
                point["current"].pop("rain", None)
                point["current"].pop("gauges", None)
        route.fulfill(json=frames)

    page.route("**/api/map?*", legacy)
    page.goto(os.getenv("MAP_URL", "http://127.0.0.1:3000"), wait_until="domcontentloaded")
    page.get_by_text("Brak pomiaru", exact=True).wait_for()
    page.get_by_role("button", name="Opady", exact=True).click()
    expect(page.get_by_role("button", name="Cząsteczki wiatru")).to_have_attribute("aria-pressed", "true")
    page.get_by_role("button", name="Świat", exact=True).click()
    page.wait_for_function('Number(document.querySelector(".map-view").dataset.zoom)<2')
    page.wait_for_timeout(300)
    assert not fields and not errors, (fields, errors)
    print("Sensors only OK, no global model requests")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as runner:
        chromium = runner.chromium.launch(
            executable_path=sys.argv[2] if len(sys.argv) > 2 else None,
            args=["--enable-unsafe-swiftshader"],
        )
        for size in [(1440, 900), (390, 844)]:
            verify(chromium, *size, Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp"))
        verify_sensors_only(chromium)
        chromium.close()
