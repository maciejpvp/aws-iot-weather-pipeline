"""Render a dashboard from a station inventory or a configured fleet size."""
import json
from pathlib import Path
import re
import sys

root = Path(__file__).parent
fleet = "--fleet" in sys.argv
configuration = json.load(sys.stdin)
if fleet:
    if type(configuration) is not int or configuration < 1:
        sys.exit("Provide a positive JSON integer for the fleet size")
else:
    stations = configuration
    if not isinstance(stations, dict) or not stations or not all(
        re.fullmatch(r"[a-zA-Z0-9_-]+", slug) for pair in stations.items() for slug in pair
    ):
        sys.exit("Provide a nonempty JSON map of station IDs to city slugs")

source = {"type": "grafana-athena-datasource", "uid": "${DS_ATHENA}"}
connection_args = {"region": "__default", "catalog": "__default", "database": "__default"}
filters = "AND city IN (${city:sqlstring}) AND station_id IN (${station:sqlstring})"
if fleet:
    filters = """AND ('*' IN (${city:sqlstring}) OR city IN (${city:sqlstring}))
    AND ('*' IN (${station:sqlstring}) OR station_id IN (${station:sqlstring}))"""
current = (root / "current.sql").read_text().replace("-- filters", filters)
latest, _ = current.split("-- city summary", 1)

# Keep bounds constant for Athena projection. Relax a component only when
# its parent changes, e.g. include all hours when crossing midnight.
start = "from_unixtime(${__from} / 1000.0)"
end = "(from_unixtime(${__to} / 1000.0) + INTERVAL '1' HOUR)"
bounds = []
parent = ""
for column, fmt in zip(["year", "month", "day", "hour"], ["%Y", "%m", "%d", "%H"]):
    predicate = f"{column} BETWEEN date_format({start}, '{fmt}') AND date_format({end}, '{fmt}')"
    if parent:
        predicate += f" OR date_format({start}, '{parent}') <> date_format({end}, '{parent}')"
    bounds.append(f"AND ({predicate})")
    parent += fmt
partitions = "\n    ".join(bounds)
history = (root / "history.sql").read_text().replace("-- filters", filters).replace(
    "-- partitions", partitions)

if fleet:
    status = latest.replace("INTERVAL '5' MINUTE", "INTERVAL '1' HOUR") + """
SELECT city, station_id, temperature, humidity, pressure, wind_speed,
       to_iso8601(event_time) AS last_seen,
       CASE WHEN event_time < current_timestamp - INTERVAL '5' MINUTE THEN 'Stale'
            ELSE 'Active' END AS status
FROM ranked WHERE rn = 1 ORDER BY event_time DESC, city"""
    # A national envelope is readable even when thousands of cities are selected.
    history = history.replace("city, avg(temperature)", "avg(temperature)").replace(
        "GROUP BY 1, 2 ORDER BY 1, 2", "GROUP BY 1 ORDER BY 1")
else:
    inventory = ", ".join(f"('{city}', '{sid}')" for sid, city in stations.items())
    status = latest.replace("INTERVAL '5' MINUTE", "INTERVAL '1' HOUR") + f""",
inventory(city, station_id) AS (VALUES {inventory})
SELECT city, station_id, to_iso8601(event_time) AS last_seen,
       CASE WHEN event_time IS NULL THEN 'No valid reading in 1h'
            WHEN event_time < current_timestamp - INTERVAL '5' MINUTE THEN 'Stale'
            ELSE 'Active' END AS status
FROM inventory LEFT JOIN (SELECT * FROM ranked WHERE rn = 1) USING (city, station_id)
WHERE true {filters} ORDER BY city, station_id"""

panels = []


def panel(title, kind, sql, x, y, width, height, unit="short", options=None):
    panels.append({
        "id": len(panels) + 1, "title": title, "type": kind, "datasource": source,
        "gridPos": {"x": x, "y": y, "w": width, "h": height},
        "fieldConfig": {"defaults": {"unit": unit, "noValue": "No fresh data"}, "overrides": []},
        "options": options or {},
        "targets": [{"refId": "A", "datasource": source, "rawSQL": sql,
                     "connectionArgs": connection_args,
                     "format": 0 if kind == "timeseries" else 1}],
    })


for i, (metric, unit) in enumerate([("temperature", "celsius"), ("humidity", "percent"),
                                    ("pressure", "pressurehpa"), ("wind_speed", "velocitykmh")]):
    sql = f"{latest}\nSELECT city, avg({metric}) AS {metric} FROM ranked WHERE rn = 1 GROUP BY city"
    if fleet:
        panel(metric.replace("_", " ").title() + " · mean", "stat",
              f"{latest}\nSELECT avg({metric}) AS {metric} FROM ranked WHERE rn = 1",
              5 * i, 0, 5, 4, unit, {"colorMode": "value", "textMode": "value"})
        panels[-1]["fieldConfig"]["defaults"].update(
            color={"mode": "fixed", "fixedColor": ["orange", "blue", "green", "purple"][i]}, decimals=1)
        continue
    panel(metric.replace("_", " ").title() + " · last 5 min", "stat", sql, 6 * i, 0, 6, 4, unit,
          {"reduceOptions": {"values": True, "fields": ""}})
    panels[-1]["transformations"] = [{"id": "rowsToFields", "options": {"mappings": [
        {"fieldName": "city", "handlerKey": "field.name"},
        {"fieldName": metric, "handlerKey": "field.value"}]}}]
panel("Temperature · mean, min and max" + ("" if fleet else " per city"), "timeseries",
      history, 0, 4, 16, 9, "celsius")
panel("Warmest cities · °C" if fleet else "City temperature · last 5 min", "barchart",
      latest + "\nSELECT city, avg(temperature) AS temperature FROM ranked WHERE rn = 1 GROUP BY city"
      + (" ORDER BY temperature DESC LIMIT 10" if fleet else ""),
      16, 4, 8, 9, "celsius")
panel("Fresh stations · last 5 min", "geomap",
      latest + """\nSELECT city, station_id, latitude, longitude, temperature, humidity,
      pressure, wind_speed, to_iso8601(event_time) AS measured_at FROM ranked
      WHERE rn = 1 AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180""",
      0, 13, 12, 10, options={"view": {"id": "fit", "allLayers": True},
      "layers": [{"type": "markers", "name": "Stations", "location": {
          "mode": "coords", "latitude": "latitude", "longitude": "longitude"}}]})
panel("Station freshness · last hour UTC", "table", status, 12, 13, 12, 10)


if fleet:
    chart, bars, geo, table = panels[4:]
    panel(f"Active / {configuration:,}", "stat",
          latest.replace(filters, "") + " SELECT count(*) AS active FROM ranked WHERE rn = 1",
          20, 0, 4, 4, "locale", {"textMode": "value"})
    coverage = panels.pop()
    coverage["fieldConfig"]["defaults"].update(decimals=0, color={"mode": "fixed", "fixedColor": "green"})
    table["fieldConfig"]["overrides"] = [
        {"matcher": {"id": "byName", "options": field},
         "properties": [{"id": "unit", "value": unit}, {"id": "decimals", "value": 1}]}
        for field, unit in [("temperature", "celsius"), ("humidity", "percent"),
                            ("pressure", "pressurehpa"), ("wind_speed", "velocitykmh")]
    ]
    table["title"] = "Readings · stations seen in the last hour"
    geo["gridPos"].update(x=0, y=4, w=15, h=17)
    geo["options"]["view"] = {"id": "coords", "lat": 52.05, "lon": 19.35, "zoom": 5.4}
    geo["options"]["layers"][0]["config"] = {"style": {
        "size": {"fixed": 4}, "opacity": 0.8, "color": {"field": "temperature"}}}
    geo["fieldConfig"]["defaults"].update(color={"mode": "continuous-BlYlRd"})
    bars["gridPos"].update(x=15, y=4, w=9, h=9)
    bars["options"] = {"orientation": "horizontal"}
    chart["gridPos"].update(x=15, y=13, w=9, h=8)
    table["gridPos"].update(x=0, y=21, w=24, h=10)
    panels = panels[:4] + [coverage, geo, bars, chart, table]


def variable(name, column):
    settings = {"name": name, "multi": True, "includeAll": True,
                "current": {"text": "All", "value": "$__all"}}
    if fleet:
        sql = f"""SELECT DISTINCT {column}
FROM weather.telemetry
WHERE trim({column}) <> ''
    {partitions}
    AND to_unixtime(try(from_iso8601_timestamp("timestamp"))) BETWEEN ${{__from}} / 1000.0 AND ${{__to}} / 1000.0
ORDER BY {column}"""
        return {**settings, "type": "query", "allValue": "'*'", "refresh": 2, "datasource": source,
                "query": {"rawSQL": sql, "connectionArgs": connection_args, "format": 1}}
    values = stations.values() if name == "city" else stations
    return {**settings, "type": "custom", "query": ",".join(sorted(set(values)))}


json.dump({"title": "Weather stations", "uid": "weather-stations", "schemaVersion": 39,
           "__inputs": [{"name": "DS_ATHENA", "label": "Weather Athena", "type": "datasource",
                         "pluginId": source["type"], "pluginName": "Amazon Athena"}],
           "timezone": "utc", "time": {"from": "now-6h", "to": "now"}, "refresh": "5m",
           "templating": {"list": [variable("city", "city"), variable("station", "station_id")]},
           "panels": panels}, sys.stdout, indent=2)
