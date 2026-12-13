"""Rebuild the embedded city sample from a GeoNames cities15000.zip extract.

Source: https://download.geonames.org/export/dump/cities15000.zip
© GeoNames, CC BY 4.0. Choose capitals, then populous places spaced across
the continent. Polish cities come from the existing poland.csv sample.
"""
import csv
from math import cos, hypot, radians
from pathlib import Path
import re
import sys
from zipfile import ZipFile

COUNTRIES = set("""
AD AL AM AT AX AZ BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GE GG GI GR
HR HU IE IM IS IT JE KZ LI LT LU LV MC MD ME MK MT NL NO PT RO RS RU SE SI SJ
SK SM TR UA VA XK
""".split())
OUT = Path(__file__).resolve().parents[1] / "cmd/weather-sim/simulate/europe.csv"


def candidates(source):
    with ZipFile(source) as archive, archive.open("cities15000.txt") as rows:
        for line in rows:
            fields = line.decode().split("\t")
            country, kind = fields[8], fields[7]
            if country not in COUNTRIES or kind not in {"PPLC", "PPLA", "PPLA2", "PPL"}:
                continue
            lat, lon = map(float, fields[4:6])
            if not (34 <= lat <= 79 and -25 <= lon <= 60):
                continue
            if country == "KZ" and (lon > 51.6 or lat < 48):
                continue
            if country == "TR" and (lon > 29.1 or lat < 40.1):
                continue
            slug = re.sub("[^a-z0-9]+", "-", fields[2].lower()).strip("-")
            yield (kind != "PPLC", -int(fields[14]), country, slug, lat, lon,
                   max(0, int(fields[15] or fields[16])))


def sample(source):
    sites = []
    for secondary, _, country, slug, lat, lon, elevation in sorted(candidates(source)):
        # Approximate kilometres suffice for spacing. Keep at least one place
        # per territory even where its capital touches another city.
        if secondary and any(
            code == country and (slug == name or
            111 * hypot(lat-y, (lon-x)*cos(radians(lat))) < (215 if country == "RU" else 155))
            for code, name, y, x, _ in sites
        ):
            continue
        sites.append((country, slug, lat, lon, elevation))
    missing = COUNTRIES - {site[0] for site in sites}
    if missing:
        raise ValueError(f"Missing countries: {sorted(missing)}")
    with OUT.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["country", "city", "latitude", "longitude", "elevation"])
        writer.writerows(sites)


if __name__ == "__main__":
    sample(sys.argv[1])
