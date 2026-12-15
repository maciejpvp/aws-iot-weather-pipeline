import { language } from "./i18n";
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
const countries = {
  pl: new Intl.DisplayNames(["pl"], { type: "region" }),
  en: new Intl.DisplayNames(["en"], { type: "region" }),
};
const translatedCities: Record<string, string> = {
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
};
const localNames: Record<string, string> = {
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
  if (/^@[A-Z]{2}$/.test(name))
    return countries[language].of(name.slice(1)) ?? name;
  if (Object.hasOwn(localNames, name)) return localNames[name];
  if (language === "pl" && Object.hasOwn(translatedCities, name))
    return translatedCities[name];
  if (language === "en") {
    if (name === "koeln") return "Cologne";
    if (/^(Sektor|Ulica) [0-9]+$/.test(name))
      return name.replace("Sektor", "Sector").replace("Ulica", "Street");
  }
  if (/^(pl|eu)-/.test(name)) return name;
  return name
    .split("-")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}
const formats = new Map<string, Intl.NumberFormat>();
export function formatNumber(x: number, precision = 1, signed = false) {
  const key = language + precision + ":" + signed;
  if (!formats.has(key))
    formats.set(
      key,
      new Intl.NumberFormat(language === "pl" ? "pl-PL" : "en-GB", {
        minimumFractionDigits: precision,
        maximumFractionDigits: precision,
        signDisplay: signed ? "exceptZero" : "auto",
      }),
    );
  return formats
    .get(key)!
    .format(Math.abs(x) < 0.5 / 10 ** precision ? 0 : x)
    .replace("-", "−");
}
export const number = (x: number) => formatNumber(x);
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
