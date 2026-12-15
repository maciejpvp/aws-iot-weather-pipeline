import { ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { overviewZoom, projection, type Camera } from "./camera";
import { citySize } from "./citySize";
import {
  label,
  levelOf,
  number,
  value,
  type Layer,
  type Point,
} from "./weather";

type Site = {
  point: Point;
  x: number;
  y: number;
  name: string;
  reading: string;
};
type Caption = Site & { dx: number; dy: number; half: number };
const position = ({ point }: Site): [number, number] => [
  point.current.lon,
  point.current.lat,
];

function reading(p: Point, layer: Layer) {
  const v = value(p, layer);
  if (v == null) return "—";
  const suffix =
    layer === "rain" ? " mm/h" : layer === "windSpeed" ? " km/h" : "°";
  return (layer === "change" && v >= 0.05 ? "+" : "") + number(v) + suffix;
}

export function projectSites(points: Point[], camera: Camera, layer: Layer) {
  const { project } = projection(camera);
  const sites: Site[] = [];
  for (const point of points) {
    const [x, y] = project(point.current.lon, point.current.lat);
    if (x < 0 || x > camera.width || y < 0 || y > camera.height) continue;
    sites.push({
      point,
      x,
      y,
      name: label(point.name),
      reading: reading(point, layer),
    });
  }
  return sites.sort((a, b) => b.point.current.count - a.point.current.count);
}

// A caption may move to another side of its marker, but never covers a dot.
// Only a bounded number of captions fit on screen, even for dense station data.
export function captions(
  sites: Site[],
  camera: Camera,
  selected?: string,
  hovered?: string,
) {
  const { width, height } = camera;
  const compact = width < 600;
  const placed: Caption[] = [];
  const priority = (s: Site) =>
    s.point.path === selected ? 2 : s.point.path === hovered ? 1 : 0;
  const ordered = [...sites].sort((a, b) => priority(b) - priority(a));
  for (const site of ordered) {
    const important = priority(site) > 0;
    if (!important && camera.zoom < overviewZoom) break;
    const half = Math.ceil(
      Math.max(26, site.name.length * 3.65, site.reading.length * 4.6),
    );
    const area =
      site.point.path === selected
        ? citySize(selected, camera.zoom)
        : undefined;
    const offsets = important
      ? [
          [0, -(area?.captionOffset(site.point.current.lat) ?? 26)],
          [0, 26],
          [half + 12, 0],
          [-half - 12, 0],
        ]
      : [[0, -26]];
    for (const [dx, dy] of offsets) {
      const x = site.x + dx,
        y = site.y + dy;
      if (
        x - half < 3 ||
        x + half > width - 3 ||
        y < 19 ||
        y > height - 19 ||
        (x + half > width - 318 && y > height - 54) ||
        (x + half > width - 120 && y > height - 96) ||
        (y < 82 && x - half < 430) ||
        (x + half > width - 65 && y < (compact ? 316 : 270)) ||
        (x - half < (compact ? 238 : 286) && y > height - 126)
      )
        continue;
      if (
        placed.some(
          (c) =>
            Math.abs(x - c.x - c.dx) < half + c.half + 10 &&
            Math.abs(y - c.y - c.dy) < 44,
        )
      )
        continue;
      if (
        sites.some(
          (other) =>
            Math.abs(other.x - x) < half + 5 && Math.abs(other.y - y) < 22,
        )
      )
        continue;
      placed.push({ ...site, dx, dy, half });
      break;
    }
  }
  return placed;
}

// Resolve pointer targets independently from painter's order. In a cluster
// an exact hit on a small dot always wins over a nearby selection or label.
export function hitSite(
  x: number,
  y: number,
  sites: Site[],
  labels: Caption[],
  radius: number,
) {
  let nearest: Point | undefined;
  let distance = radius * radius;
  for (const site of sites) {
    const d = (site.x - x) ** 2 + (site.y - y) ** 2;
    if (d < distance) {
      nearest = site.point;
      distance = d;
    }
  }
  return (
    nearest ??
    labels.find(
      (c) =>
        Math.abs(x - c.x - c.dx) <= c.half && Math.abs(y - c.y - c.dy) <= 17,
    )?.point
  );
}

export function siteLayers(
  sites: Site[],
  labels: Caption[],
  camera: Camera,
  selected?: string,
  hovered?: string,
) {
  const compact = camera.width < 600;
  const shared = {
    data: labels,
    getPosition: position,
    characterSet: "auto" as const,
    fontFamily: '"Inter Variable", Arial, sans-serif',
    fontSettings: { sdf: true, radius: 12, smoothing: 0.21 },
    outlineColor: [255, 255, 255, 235] as [number, number, number, number],
    outlineWidth: 4.5,
  };
  const emphasis = sites.filter(
    (s) => s.point.path === selected || s.point.path === hovered,
  );
  const isCityOrDistrict = ({ point }: Site) => {
    const level = levelOf(point.path);
    return level === 0 || level === 1;
  };
  return [
    new ScatterplotLayer<Site>({
      id: "sites",
      data: sites,
      getPosition: position,
      radiusUnits: "pixels",
      getRadius: camera.zoom < overviewZoom ? 2.3 : 3.5,
      getFillColor: [51, 81, 91],
      stroked: true,
      getLineColor: [255, 255, 255],
      getLineWidth: 1.5,
      lineWidthUnits: "pixels",
    }),
    new ScatterplotLayer<Site>({
      id: "focus-ring",
      data: emphasis.filter((s) => !isCityOrDistrict(s)),
      getPosition: position,
      radiusUnits: "pixels",
      getRadius: (s) => (s.point.path === selected ? 7 : 9),
      stroked: true,
      filled: false,
      getLineWidth: (s) => (s.point.path === selected ? 1.8 : 1.3),
      lineWidthUnits: "pixels",
      getLineColor: (s) =>
        s.point.path === selected ? [17, 54, 67] : [36, 93, 104],
    }),
    new ScatterplotLayer<Site>({
      id: "local-focus",
      data: emphasis.filter(isCityOrDistrict),
      getPosition: position,
      radiusUnits: "pixels",
      getRadius: (s) => (s.point.path === selected ? 6 : 5),
      getFillColor: (s) =>
        s.point.path === selected ? [9, 46, 59] : [36, 120, 132],
      stroked: true,
      getLineColor: [255, 255, 255],
      getLineWidth: 1.8,
      lineWidthUnits: "pixels",
    }),
    labels.length > 0 &&
      new TextLayer<Caption>({
        ...shared,
        id: "places",
        getText: (s) => s.name,
        fontWeight: 550,
        getSize: compact ? 11 : 12,
        getPixelOffset: (s) => [s.dx, s.dy + 8],
        getColor: [34, 58, 66],
      }),
    labels.length > 0 &&
      new TextLayer<Caption>({
        ...shared,
        id: "readings",
        getText: (s) => s.reading,
        fontWeight: 650,
        getSize: compact ? 14 : 16,
        getPixelOffset: (s) => [s.dx, s.dy - 8],
        getColor: [19, 43, 51],
      }),
  ];
}
