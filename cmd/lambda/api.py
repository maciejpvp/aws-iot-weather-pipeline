"""API Gateway v2 routes for sign-in configuration and the versioned map."""

import json
import os
import re
import time

from storage import (
    DB,
    HISTORY_MS,
    MANIFEST,
    TABLE,
    country,
    now_ms,
    page_key,
    read,
    utc,
    valid_name,
    versions,
)


def response(status, data):
    return {
        "statusCode": status,
        "body": json.dumps(data, separators=(",", ":"), ensure_ascii=False),
        "headers": {
            "content-type": "application/json",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
        },
    }


def history(parent, page, after):
    frames = {ms: {"at": utc(ms), "points": []} for ms in versions(after)}
    keys = [page_key(parent, ms, page) for ms in frames]
    for attempt in range(5):
        if not keys:
            break
        result = DB.batch_get_item(RequestItems={TABLE: {"Keys": keys, "ConsistentRead": True}})
        for row in result["Responses"].get(TABLE, []):
            ms = int(row["sk"]["S"].split("#")[0])
            frames[ms] = json.loads(row["body"]["S"])
        keys = result.get("UnprocessedKeys", {}).get(TABLE, {}).get("Keys")
        if keys:
            time.sleep(0.05 * 2**attempt)
    if keys:
        raise RuntimeError("unprocessed map reads")
    return list(frames.values())


def map_query(query):
    parent = query.get("parent", "")
    parts = parent.split("/") if parent else []
    if parts and parts[0].startswith("@") and country(parts[0][1:]):
        parts = parts[1:]
    if len(parts) > 3:
        return response(400, {"error": "invalid depth"})
    if not all(map(valid_name, parts)):
        return response(400, {"error": "invalid parent"})
    raw_page = query.get("page") or "0"
    if not re.fullmatch("[0-9]{1,5}", raw_page) or int(raw_page) > 10000:
        return response(400, {"error": "invalid page"})
    page = int(raw_page)
    version, after = query.get("version"), query.get("after")
    cutoff = now_ms() - HISTORY_MS
    if query.get("history") or after:
        if query.get("history") != "1" or version:
            return response(400, {"error": "invalid history request"})
        if after and (not re.fullmatch("[0-9]{13}", after) or int(after) <= 0):
            return response(400, {"error": "invalid cursor"})
        return response(200, history(parent, page, max(int(after or 0), cutoff)))
    if version:
        if not re.fullmatch("[0-9]{13}", version) or not cutoff < int(version) <= now_ms() + 60_000:
            return response(400, {"error": "invalid version"})
    else:
        manifest = read(MANIFEST)
        version = manifest["generation"]["S"] if manifest else None
    row = read(page_key(parent, int(version), page)) if version else None
    if not row:
        return response(404, {"error": "no data"})
    return response(200, json.loads(row["body"]["S"]))


def handler(event, context):
    route = event["routeKey"]
    if route == "GET /api/config":
        return response(
            200,
            {
                "authority": os.environ["ISSUER"],
                "clientId": os.environ["CLIENT_ID"],
                "domain": os.environ["DOMAIN"],
            },
        )
    if route != "GET /api/map":
        return {"statusCode": 404}
    if not event.get("requestContext", {}).get("authorizer", {}).get("jwt"):
        return {"statusCode": 401}
    try:
        return map_query(event.get("queryStringParameters") or {})
    except Exception as error:
        print("read map:", error)
        return response(503, {"error": "unavailable"})
