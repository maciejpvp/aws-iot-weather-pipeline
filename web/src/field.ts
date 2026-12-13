import { latitude, mercX, mercY, wrap } from "./camera";
import { resolution, type Tile, type Cell } from "./tiles";
import { levelOf, value, type Layer, type Point } from "./weather";

const colors = {
  temperature: [
    "#8646d0",
    "#525cda",
    "#288be6",
    "#2fc2da",
    "#37cf98",
    "#d7dd55",
    "#ff9443",
    "#ea374d",
    "#94165e",
  ],
  change: ["#2661ec", "#30b7ef", "#8eacc3", "#ff9845", "#ee304f"],
  windSpeed: ["#28568f", "#20b5c5", "#81e1b4", "#fbca40", "#f26058", "#b42aad"],
  rain: ["#2848ad", "#199bea", "#13e4cf", "#fee843", "#ff7734", "#f42890"],
};
export const gradient = (layer: Layer) =>
  "linear-gradient(90deg," + colors[layer].join(",") + ")";
function palette(layer: Layer) {
  const c = colors[layer].map((hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)),
  );
  return Array.from({ length: 256 }, (_, i) => {
    const f = (i / 255) * (c.length - 1);
    const k = Math.min(c.length - 2, Math.floor(f));
    return c[k].map((v, j) => v + (c[k + 1][j] - v) * (f - k));
  });
}
function background(c: Cell, layer: Layer, previous?: Cell) {
  switch (layer) {
    case "temperature":
      return c[0];
    case "change":
      return c[0] - (previous?.[0] ?? c[0]);
    case "windSpeed":
      return Math.hypot(c[1], c[2]);
    case "rain":
      return c[3];
  }
}

// Inverse distance weighting in projected space. Taper each observation
// according to its spatial scale. Without a model, gaps stay transparent.
function observations(tile: Tile, points: Point[], layer: Layer) {
  const { x, y, n } = tile;
  return points.flatMap((p) => {
    const radius =
      ([6, 2.6, 0.18, 0.035, 0.008][levelOf(p.path) + 1] * n) / 360;
    const u = wrap(mercX(p.current.lon) * n - x - 0.5 + n / 2, n) + 0.5 - n / 2;
    const v = mercY(p.current.lat) * n - y;
    if (u < -radius || u > 1 + radius || v < -radius || v > 1 + radius)
      return [];
    return [
      {
        u,
        v,
        r2: radius * radius,
        scalar: value(p, layer),
        east: p.current.east,
        north: p.current.north,
      },
    ];
  });
}

export const period = 3;
export type Trail = { path: [number, number][]; times: number[] };
function trails(tile: Tile, wind: Float32Array) {
  const steps = resolution(tile);
  const lines: Trail[] = [];
  let seed = 1 + tile.x * 113 + tile.y * 313;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const count = tile.n === 1 ? 550 : 780;
  for (let i = 0; i < count; i++) {
    let u = random(),
      v = random();
    const path: Trail["path"] = [];
    for (let j = 0; j <= 6; j++) {
      const k =
        2 * (Math.round(v * steps) * (steps + 1) + Math.round(u * steps));
      const east = wind[k],
        north = wind[k + 1];
      if (Math.hypot(east, north) < 0.4) break;
      path.push([
        (360 * (tile.x + u)) / tile.n - 180,
        latitude((tile.y + v) / tile.n),
      ]);
      u += east * 0.001;
      v -= north * 0.001;
      if (u < 0 || v < 0 || u > 1 || v > 1) break;
    }
    if (path.length < 2) continue;
    const phase = random() * period;
    // Two overlapping cycles keep the trailing segment visible at the seam.
    for (const start of [phase - period, phase])
      lines.push({
        path,
        times: path.map((_, j) => start + (j * period) / 6),
      });
  }
  return lines;
}

export function field(
  tile: Tile,
  points: Point[],
  layer: Layer,
  particles: boolean,
  range: [number, number],
) {
  const { x, y, n, model, baseline } = tile;
  const steps = resolution(tile);
  const sites = observations(tile, points, layer);
  const bounds: [number, number, number, number] = [
    (x / n) * 360 - 180,
    latitude((y + 1) / n),
    ((x + 1) / n) * 360 - 180,
    latitude(y / n),
  ];
  const image = document.createElement("canvas");
  const size = (image.width = image.height = steps + 1);
  const ctx = image.getContext("2d")!;
  const pixels = ctx.createImageData(size, size);
  const wind = new Float32Array(size * size * 2);
  const [min, max] = range;
  const ramp = palette(layer);
  for (let i = 0; i < size * size; i++) {
    const u = (i % size) / steps,
      v = Math.floor(i / size) / steps;
    const cell = model?.[i];
    let total = 0,
      east = 0,
      north = 0,
      weight = 0,
      scalar = 0,
      coverage = 0,
      windCoverage = 0;
    for (const p of sites) {
      let dx = Math.abs(u - p.u);
      dx = Math.min(dx, n - dx);
      const d2 = dx * dx + (v - p.v) ** 2;
      if (d2 >= p.r2) continue;
      const fade = (1 - d2 / p.r2) ** 2;
      const w = fade / (d2 + 1e-10);
      total += w;
      east += p.east * w;
      north += p.north * w;
      windCoverage = Math.max(windCoverage, fade);
      if (p.scalar == null) continue;
      weight += w;
      scalar += p.scalar * w;
      coverage = Math.max(coverage, fade);
    }
    const mix = cell ? windCoverage : 1;
    wind[2 * i] =
      (total ? (east / total) * mix : 0) + (cell?.[1] ?? 0) * (1 - mix);
    wind[2 * i + 1] =
      (total ? (north / total) * mix : 0) + (cell?.[2] ?? 0) * (1 - mix);
    if (!weight && !cell) continue;
    const sample = weight ? scalar / weight : 0;
    const val = cell
      ? background(cell, layer, baseline?.[i]) * (1 - coverage) +
        sample * coverage
      : sample;
    const t = Math.max(0, Math.min(1, (val - min) / (max - min)));
    pixels.data.set(ramp[Math.round(t * 255)], i * 4);
    pixels.data[i * 4 + 3] =
      255 *
      (cell ? 1 : coverage) *
      (layer === "rain" ? Math.min(1, val * 1.6) : 1);
  }
  ctx.putImageData(pixels, 0, 0);
  return {
    key: tile.key,
    image,
    bounds,
    lines: particles ? trails(tile, wind) : [],
  };
}
