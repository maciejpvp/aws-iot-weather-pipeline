export type Stats = {
  bounds: [number, number, number, number];
  lat: number;
  lon: number;
  count: number;
  temperature: number;
  min: number;
  max: number;
  pressure: number;
  rain?: number | null;
  gauges?: number;
  humidity: number;
  windSpeed: number;
  east: number;
  north: number;
  latest: string;
};
export type Sample = { name: string; current: Stats };
export type Page = { at: string; points: Sample[]; next?: number };
export type Point = Sample & {
  path: string;
  previous: Stats | null;
  parent: string;
};
export type Layer = "temperature" | "change" | "windSpeed" | "rain";

// Grouped paths start at a country. Legacy stations start at a city.
export function levelOf(path: string) {
  return path.split("/").length - (path.startsWith("@") ? 2 : 1);
}
const countries = new Intl.DisplayNames(["pl"], { type: "region" });
const cities: Record<string, string> = {
  london: "Londyn",
  paris: "Paryż",
  madrid: "Madryt",
  rome: "Rzym",
  kyiv: "Kijów",
  moscow: "Moskwa",
  vienna: "Wiedeń",
  prague: "Praga",
  munich: "Monachium",
  lisbon: "Lizbona",
  athens: "Ateny",
  brussels: "Bruksela",
  warsaw: "Warszawa",
  gdansk: "Gdańsk",
  krakow: "Kraków",
  wroclaw: "Wrocław",
  poznan: "Poznań",
  lodz: "Łódź",
  bialystok: "Białystok",
  rzeszow: "Rzeszów",
  torun: "Toruń",
  "zielona-gora": "Zielona Góra",
  slupsk: "Słupsk",
};
export function label(name: string) {
  if (/^@[A-Z]{2}$/.test(name)) return countries.of(name.slice(1)) ?? name;
  if (Object.hasOwn(cities, name)) return cities[name];
  if (/^(pl|eu)-/.test(name)) return name;
  return name
    .split("-")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}
export const number = (x: number) =>
  (Math.abs(x) < 0.05 ? 0 : x).toFixed(1).replace(".", ",");
export const signed = (x: number) => (x >= 0.05 ? "+" : "") + number(x);
const timeFormat = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  hour: "2-digit",
  minute: "2-digit",
});
export const clock = (date: string | number) =>
  timeFormat.format(new Date(date));
export function change(p: Point) {
  return p.current && p.previous
    ? p.current.temperature - p.previous.temperature
    : null;
}
export function value(p: Point, layer: Layer) {
  return layer === "change" ? change(p) : p.current[layer];
}
export const ranges: Record<Layer, [number, number]> = {
  temperature: [-30, 40],
  change: [-3, 3],
  windSpeed: [0, 40],
  rain: [0, 12],
};
// A single range for the selected history keeps colors comparable during replay.
export function scale(
  layer: Layer,
  frames: Page[],
  zoom: number,
): [number, number] {
  if (layer !== "temperature" || zoom < 4) return ranges[layer];
  let lo = Infinity,
    hi = -Infinity;
  for (const frame of frames)
    for (const p of frame.points) {
      lo = Math.min(lo, p.current.temperature);
      hi = Math.max(hi, p.current.temperature);
    }
  if (!Number.isFinite(lo)) return ranges[layer];
  const margin = Math.max(0.2, ((zoom < 8.7 ? 12 : 2) - (hi - lo)) / 2);
  return [Math.floor((lo - margin) * 2) / 2, Math.ceil((hi + margin) * 2) / 2];
}
export const units = {
  temperature: "°C",
  change: "°C",
  windSpeed: "km/h",
  rain: "mm/h",
};

// Compare wind at the warmer point with the bearing to a warming point.
// This is an alignment indicator only. It does not estimate travel time.
export function alignment(points: Point[], selected: Point) {
  let best = 0;
  let pair: { from: Point; to: Point } | undefined;
  for (const other of points) {
    if (other === selected || !selected.current || !other.current) continue;
    const [from, to] =
      selected.current.temperature > other.current.temperature
        ? [selected, other]
        : [other, selected];
    const a = from.current!,
      b = to.current!;
    if (a.temperature - b.temperature < 0.5 || (change(to) ?? 0) < 0.3)
      continue;
    const dx = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) * Math.PI) / 360);
    const dy = b.lat - a.lat;
    const speed = Math.hypot(a.east, a.north);
    const distance = Math.hypot(dx, dy);
    if (speed < 15 || !distance) continue;
    const dot = (dx * a.east + dy * a.north) / distance;
    if (dot / speed >= Math.cos(Math.PI / 12) && dot > best) {
      best = dot;
      pair = { from, to };
    }
  }
  return pair;
}
