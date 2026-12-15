"""Validate the IoT projection and record one idempotent observation."""

import math
import re

from storage import (
    DB,
    FRESH_MS,
    SHARDS,
    TABLE,
    country,
    epoch_ms,
    instant,
    item,
    key,
    now_ms,
    valid_name,
)

RANGES = {
    "latitude": (-90, 90),
    "longitude": (-180, 180),
    "temperature": (-100, 80),
    "humidity": (0, 100),
    "wind_speed": (0, 500),
    "pressure": (0, 1200),
    "wind_direction": (0, 360),
    "rain_mm_h": (0, 1000),
}


def observation(event, now):
    station, city, eid = event["station_id"], event["city"], event["event_id"]
    if not (
        re.fullmatch("[a-zA-Z0-9_-]{1,100}", station)
        and re.fullmatch("[a-zA-Z0-9_-]{1,64}", city)
        and isinstance(eid, str)
        and 1 <= len(eid.encode()) <= 128
        and valid_name(event["district"])
        and valid_name(event["street"])
    ):
        raise ValueError("invalid station or event")
    reading = {k: event[k] for k in ("station_id", "city", "event_id", "district", "street", "timestamp")}
    if event.get("country") not in (None, ""):
        if not country(event["country"]):
            raise ValueError("invalid country")
        reading["country"] = event["country"]
    for field, (low, high) in RANGES.items():
        value = event.get(field)
        if field == "rain_mm_h" and value is None:
            continue
        if type(value) not in (float, int) or not math.isfinite(value) or not low <= value <= high:
            raise ValueError("invalid " + field)
        reading[field] = value
    if reading["pressure"] == 0 or reading["wind_direction"] == 360:
        raise ValueError("invalid pressure or wind direction")
    if not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)", event["timestamp"]):
        raise ValueError("expected RFC3339 timestamp")
    ms = epoch_ms(instant(event["timestamp"]))
    if not now - FRESH_MS <= ms <= now + 60_000:
        raise ValueError("event outside serving window")
    # FNV-1a, matching the original Go partition keys.
    h = 2166136261
    for byte in station.encode():
        h = ((h ^ byte) * 16777619) & 0xFFFFFFFF
    return item(key(f"RAW#{h % SHARDS:02d}", f"{ms:013d}#{station}#{eid}"), reading, ms + 1_800_000)


def handler(event, context):
    DB.put_item(TableName=TABLE, Item=observation(event, now_ms()))
