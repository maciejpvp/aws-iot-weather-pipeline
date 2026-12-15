"""Publish a complete generation from the latest fresh observation per station."""

import json
import math
import time

from storage import (
    DB,
    FRESH_MS,
    HISTORY_MS,
    MANIFEST,
    SHARDS,
    TABLE,
    epoch_ms,
    instant,
    item,
    now_ms,
    page_key,
    utc,
    versions,
)


def recent(at):
    for shard in range(SHARDS):
        query = dict(
            TableName=TABLE,
            ConsistentRead=True,
            KeyConditionExpression="pk = :shard AND sk BETWEEN :start AND :end",
            ExpressionAttributeValues={
                ":shard": {"S": f"RAW#{shard:02d}"},
                ":start": {"S": f"{at - FRESH_MS:013d}"},
                ":end": {"S": f"{at + 1:013d}"},
            },
        )
        while True:
            result = DB.query(**query)
            for row in result["Items"]:
                yield json.loads(row["body"]["S"])
            if not result.get("LastEvaluatedKey"):
                break
            query["ExclusiveStartKey"] = result["LastEvaluatedKey"]


def stats(rows):
    n = len(rows)
    temps = [r["temperature"] for r in rows]
    rain = [r["rain_mm_h"] for r in rows if r.get("rain_mm_h") is not None]
    lat = [r["latitude"] for r in rows]
    lon = [r["longitude"] for r in rows]
    wind = [(r["wind_speed"], math.radians(r["wind_direction"])) for r in rows]
    return dict(
        count=n,
        bounds=[min(lon), min(lat), max(lon), max(lat)],
        lat=sum(lat) / n,
        lon=sum(lon) / n,
        temperature=sum(temps) / n,
        min=min(temps),
        max=max(temps),
        humidity=sum(r["humidity"] for r in rows) / n,
        pressure=sum(r["pressure"] for r in rows) / n,
        rain=sum(rain) / len(rain) if rain else None,
        gauges=len(rain),
        windSpeed=sum(speed for speed, _ in wind) / n,
        east=sum(speed * math.sin(angle) for speed, angle in wind) / n,
        north=sum(speed * math.cos(angle) for speed, angle in wind) / n,
        latest=max(rows, key=lambda r: instant(r["timestamp"]))["timestamp"],
    )


def pages(at, readings):
    latest = {}
    for r in readings:
        t = instant(r["timestamp"])
        if not at - FRESH_MS < epoch_ms(t) <= at:
            continue
        rank = (t, r["event_id"])
        old = latest.get(r["station_id"])
        if not old or rank > old[0]:
            latest[r["station_id"]] = (rank, r)

    groups = {"": {}}
    for _, r in latest.values():
        path = ["@" + r["country"]] if r.get("country") else []
        path.extend([r["city"], r["district"], r["street"], r["station_id"]])
        for i, name in enumerate(path):
            branch = groups.setdefault("/".join(path[:i]), {})
            branch.setdefault(name, []).append(r)

    stamp = utc(at)
    for parent, branch in groups.items():
        size = 64 if any(k.startswith("@") for k in branch) else 50
        names = sorted(branch)
        for start in range(0, max(1, len(names)), size):
            points = [{"name": k, "current": stats(branch[k])} for k in names[start : start + size]]
            data = {"at": stamp, "points": points}
            if start + size < len(names):
                data["next"] = start // size + 1
            yield item(page_key(parent, at, start // size), data, at + HISTORY_MS + 60_000)


def flush(batch):
    for attempt in range(6):
        result = DB.batch_write_item(RequestItems={TABLE: batch})
        batch = result.get("UnprocessedItems", {}).get(TABLE)
        if not batch:
            return
        time.sleep(0.1 * 2**attempt)
    raise RuntimeError("unprocessed map writes")


def publish(at, readings):
    batch = []
    for row in pages(at, readings):
        batch.append({"PutRequest": {"Item": row}})
        if len(batch) == 25:
            flush(batch)
            batch = []
    if batch:
        flush(batch)
    frames = (versions(at - HISTORY_MS) + [at])[-60:]
    generation = {"S": f"{at:013d}"}
    DB.put_item(
        TableName=TABLE,
        Item={
            **MANIFEST,
            "generation": generation,
            "frames": {"S": json.dumps(frames)},
            "expires": {"N": str((at + HISTORY_MS + 60_000) // 1000)},
        },
        ConditionExpression="attribute_not_exists(pk) OR generation < :next",
        ExpressionAttributeValues={":next": generation},
    )


def handler(event, context):
    at = now_ms()
    publish(at, recent(at))
