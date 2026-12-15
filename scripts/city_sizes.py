"""Rebuild the city label and outline index from the bundled GeoJSON."""
import json
import math
from pathlib import Path

AREAS = Path(__file__).resolve().parents[1] / "web" / "areas"


def projected_area(ring):
    # Shoelace area in a 512-pixel Mercator world at zoom zero.
    points = [
        (512 * lon / 360, 512 * math.asinh(math.tan(math.radians(lat))) / (2 * math.pi))
        for lon, lat in ring
    ]
    return abs(sum(x * v - u * y for (x, y), (u, v) in zip(points, points[1:]))) / 2


def dimensions(geometry):
    coords = geometry["coordinates"]
    polygons = coords if geometry["type"] == "MultiPolygon" else [coords]
    # Detached islands should not inflate the main outline's apparent size.
    area = max(projected_area(poly[0]) for poly in polygons)
    north = max(lat for poly in polygons for _, lat in poly[0])
    return [round(2 * math.sqrt(area / math.pi), 5), north]


if __name__ == "__main__":
    features = json.loads((AREAS / "cities.geojson").read_text(encoding="utf-8"))["features"]
    rows = []
    for feature in features:
        key = json.dumps(feature["properties"]["path"], ensure_ascii=False)
        rows.append(f"  {key}: {json.dumps(dimensions(feature['geometry']))}")
    (AREAS / "city-sizes.json").write_text("{\n" + ",\n".join(rows) + "\n}\n", encoding="utf-8")
