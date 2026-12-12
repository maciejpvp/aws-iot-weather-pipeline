"""Publish deterministic, spatially correlated synthetic weather through MQTT."""
import argparse
import csv
from datetime import datetime, timezone
import json
from math import cos, sin, tau
from pathlib import Path
import time

import paho.mqtt.client as mqtt

from run import environment

SITES = Path(__file__).with_name("poland.csv")


def stations(count):
    with SITES.open() as f:
        return list(csv.DictReader(f))[:count]


def reading(site, now):
    lat, lon = float(site["latitude"]), float(site["longitude"])
    # Annual and solar cycles, elevation, a moving front and fixed site variation.
    hour = now.timestamp() / 3600
    year = tau * (now.timetuple().tm_yday - 200) / 365.25
    sun = cos(tau * (hour + lon / 15 - 14) / 24)
    front = sin(hour / 13 - lon / 2 + lat / 3)
    bias = sin(int(site["id"][3:]))
    temp = (9.5 + 10.8*cos(year) + 3.8*sun - .5*(lat-52)
            - .006*float(site["elevation"]) + 4*front + bias)
    return dict(event_id=f"{site['id']}-{int(now.timestamp()*1000)}", city=site["city"],
                station_id=site["id"], timestamp=now.isoformat(timespec="milliseconds").replace("+00:00","Z"),
                latitude=lat, longitude=lon, temperature=round(temp, 1),
                humidity=round(min(100, 74-11*sun-12*front+2*bias), 1),
                pressure=round(1014+10*front+4*cos(hour/20+lat)+bias, 1),
                wind_speed=round(5+13*(1-front**2)+3*sin(lon+hour)+bias, 1))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=Path(__file__).resolve().parents[1]/".local/session")
    parser.add_argument("--count", type=int, default=3000)
    parser.add_argument("--interval", type=int, default=120, help="seconds between sweeps")
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    sites = stations(args.count)
    if not 1 <= args.count <= len(sites) or args.interval < 1:
        parser.error("Use 1–3000 stations and a positive interval")
    home = args.home.resolve()
    broker = json.loads((home/"outputs.json").read_text())["mqtt_endpoint"]
    host, port = broker.split(":")
    if host != "127.0.0.1":
        raise RuntimeError("Only a local emulator is supported")
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="weather-fleet")
    client.tls_set(environment(home)["AWS_CA_BUNDLE"], str(home/"fleet.crt"), str(home/"fleet.key"))
    client.connect(host, int(port))
    client.loop_start()
    try:
        while True:
            start = time.monotonic()
            now = datetime.now(timezone.utc)
            pending = []
            for site in sites:
                payload = reading(site, now)
                topic = f"weather/{site['city']}/{site['id']}/telemetry"
                pending.append(client.publish(topic, json.dumps(payload), qos=1))
                if len(pending) >= 100 or site is sites[-1]:
                    for message in pending:
                        message.wait_for_publish(timeout=15)
                        if not message.is_published():
                            raise TimeoutError("MQTT publish was not acknowledged")
                    pending.clear()
            print(f"{now.isoformat()} MQTT acknowledged {len(sites)} stations", flush=True)
            if args.once:
                return
            time.sleep(max(0, args.interval - (time.monotonic()-start)))
    finally:
        client.disconnect()
        client.loop_stop()


if __name__ == "__main__":
    main()
