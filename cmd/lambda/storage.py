"""Shared DynamoDB key, time and snapshot conventions."""

import json
import os
import re
import time
from datetime import datetime, timezone

import boto3

TABLE = os.environ["TABLE"]
DB = boto3.client("dynamodb")
SHARDS = 16
FRESH_MS = 300_000
HISTORY_MS = 3_600_000


def now_ms():
    return time.time_ns() // 1_000_000


def utc(ms):
    return (
        datetime.fromtimestamp(ms / 1000, timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def instant(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def epoch_ms(t):
    return int(t.timestamp()) * 1000 + t.microsecond // 1000


def valid_name(value):
    return (
        isinstance(value, str)
        and 1 <= len(value) <= 80
        and value.strip()
        and all(c.isalnum() or c in " ._'-" for c in value)
    )


def country(value):
    return re.fullmatch("[A-Z]{2}", value) is not None


def key(pk, sk):
    return {"pk": {"S": pk}, "sk": {"S": sk}}


def page_key(parent, version, page):
    return key("MAP#" + parent, f"{version:013d}#{page}")


def item(keys, body, expires):
    return {
        **keys,
        "body": {"S": json.dumps(body, separators=(",", ":"), ensure_ascii=False)},
        "expires": {"N": str(expires // 1000)},
    }


def read(keys):
    return DB.get_item(TableName=TABLE, Key=keys, ConsistentRead=True).get("Item")


MANIFEST = key("MAP#latest", "current")


def versions(after):
    manifest = read(MANIFEST)
    return [ms for ms in json.loads(manifest["frames"]["S"]) if ms > after] if manifest else []
