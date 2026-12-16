"""Contract tests with no SDK calls or AWS credentials."""

import json
import os
import unittest
from unittest.mock import Mock, patch

with patch.dict(os.environ, TABLE="weather-test"), patch.dict("sys.modules", boto3=Mock()):
    import aggregate
    import api
    import ingest
    import storage

AT = 1700000000123
SAMPLE = dict(
    station_id="pl-001",
    city="warsaw",
    country="PL",
    district="Śródmieście",
    street="Hoża",
    event_id="x",
    timestamp=storage.utc(AT),
    temperature=19,
    pressure=1013,
    humidity=50,
    latitude=52,
    longitude=21,
    wind_speed=10,
    wind_direction=359,
)


class Handlers(unittest.TestCase):
    def test_projection(self):
        row = ingest.observation(dict(SAMPLE, topic_city="warsaw"), AT)
        self.assertEqual(row["pk"]["S"], "RAW#07")
        self.assertEqual(row["sk"]["S"], "1700000000123#pl-001#x")
        self.assertEqual(row["expires"]["N"], "1700001800")
        self.assertEqual(json.loads(row["body"]["S"]), SAMPLE)
        for field in ("latitude", "longitude", "temperature", "humidity", "pressure", "wind_speed", "wind_direction"):
            missing = SAMPLE.copy()
            del missing[field]
            for event in (missing, dict(SAMPLE, **{field: None})):
                with self.subTest(field=field, missing=field not in event), self.assertRaises(ValueError):
                    ingest.observation(event, AT)
        for changes in (
            dict(temperature=-100.1),
            dict(temperature=80.1),
            dict(wind_direction=360),
            dict(pressure=0),
            dict(street="a/b"),
            dict(country="pl"),
            dict(rain_mm_h=-1),
            dict(timestamp=storage.utc(AT - 300001)),
            dict(timestamp=storage.utc(AT + 60001)),
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                ingest.observation(dict(SAMPLE, **changes), AT)

    def test_latest_and_gauges(self):
        readings = [
            SAMPLE,
            dict(SAMPLE, event_id="a", temperature=42),
            dict(SAMPLE, station_id="b", rain_mm_h=0, wind_direction=1, temperature=21),
            dict(SAMPLE, station_id="c", timestamp=storage.utc(AT - 300000)),
            dict(SAMPLE, station_id="d", timestamp=storage.utc(AT + 1)),
        ]
        rows = {r["pk"]["S"]: r for r in aggregate.pages(AT, readings)}
        self.assertIn("MAP#@PL/warsaw/Śródmieście/Hoża", rows)
        self.assertEqual(rows["MAP#"]["expires"]["N"], "1700003660")
        current = json.loads(rows["MAP#"]["body"]["S"])["points"][0]["current"]
        self.assertEqual(
            (current["count"], current["temperature"], current["gauges"], current["rain"]), (2, 20, 1, 0)
        )
        self.assertAlmostEqual(current["east"], 0)
        self.assertGreater(current["north"], 9.99)
        self.assertIsNone(aggregate.stats([SAMPLE])["rain"])

    def test_failed_write_does_not_publish(self):
        with patch.object(aggregate, "DB") as db:
            db.batch_write_item.side_effect = RuntimeError("write failed")
            with self.assertRaises(RuntimeError):
                aggregate.publish(AT, [])
            db.put_item.assert_not_called()

    def test_empty_and_paged_snapshots(self):
        empty, = aggregate.pages(AT, [])
        self.assertEqual(json.loads(empty["body"]["S"])["points"], [])
        readings = [dict(SAMPLE, station_id=f"pl-{i:03d}") for i in reversed(range(51))]
        street = "MAP#@PL/warsaw/Śródmieście/Hoża"
        first, last = (json.loads(row["body"]["S"]) for row in aggregate.pages(AT, readings)
                       if row["pk"]["S"] == street)
        self.assertEqual((len(first["points"]), first["next"]), (50, 1))
        self.assertEqual([p["name"] for p in last["points"]], ["pl-050"])
        self.assertNotIn("next", last)

    def test_selected_version_and_missing_page(self):
        parent = "warsaw/Śródmieście/Nowy Świat"
        query = {"parent": parent, "page": "1", "version": str(AT)}
        with patch.object(api, "now_ms", return_value=AT), patch.object(api, "read") as read:
            read.return_value = None
            self.assertEqual(api.map_query(query)["statusCode"], 404)
            read.assert_called_once_with(storage.page_key(parent, AT, 1))
            page = {"at": storage.utc(AT), "points": []}
            read.return_value = {"body": {"S": json.dumps(page)}}
            self.assertEqual(json.loads(api.map_query(query)["body"]), page)

    def test_routes(self):
        self.assertEqual(api.handler({"routeKey": "GET /api/map"}, None)["statusCode"], 401)
        self.assertEqual(api.handler({"routeKey": "POST /api/map"}, None)["statusCode"], 404)
        for route in ("GET /", "GET /assets/{file}"):
            self.assertEqual(api.handler({"routeKey": route}, None)["statusCode"], 404)
        for query in (
            {"parent": "@de"},
            {"parent": "@POL"},
            {"parent": "@PL/"},
            {"parent": "a/@PL"},
            {"parent": "a#b"},
            {"parent": "a/b/c/d"},
            {"parent": "@PL/a/b/c/d"},
            {"parent": "a//b"},
            {"page": "-1"},
            {"page": "10001"},
            {"version": "bad"},
            {"history": "all"},
            {"history": "1", "version": str(AT)},
            {"after": str(AT)},
            {"history": "1", "after": "bad"},
        ):
            self.assertEqual(api.map_query(query)["statusCode"], 400, query)

    def test_history_retries_and_restores_order(self):
        keys = [storage.page_key("", t, 0) for t in (AT - 1, AT)]
        row = storage.item(keys[1], {"at": storage.utc(AT), "points": [{"name": "a"}]}, AT)
        with patch.object(api, "versions", return_value=[AT - 1, AT]), patch.object(api, "DB") as db:
            db.batch_get_item.side_effect = [
                {"Responses": {storage.TABLE: [row]}, "UnprocessedKeys": {storage.TABLE: {"Keys": keys[:1]}}},
                {"Responses": {storage.TABLE: []}},
            ]
            frames = api.history("", 0, 0)
            self.assertEqual(frames[0], {"at": storage.utc(AT - 1), "points": []})
            self.assertEqual(frames[1]["points"], [{"name": "a"}])
            self.assertEqual(db.batch_get_item.call_count, 2)


if __name__ == "__main__":
    unittest.main()
