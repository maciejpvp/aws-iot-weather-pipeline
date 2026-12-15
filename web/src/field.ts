import { latitude, mercX, mercY, wrap } from "./camera";
import { resolution, type Tile, type Cell } from "./tiles";
import { levelOf, ranges, value, type Layer, type Point } from "./weather";

const colors = {
  temperature: ["#fafafa", "#181818"],
  rain: ["#ffffff00", "#181818"],
  change: ["#fafafa", "#181818"],
  windSpeed: ["#fafafa", "#181818"],
};
export const gradient = (layer: Layer) =>
  "linear-gradient(90deg in oklab," + colors[layer].join(",") + ")";

// Sample in perceptual color space once, using the same stops as the legend.
const palettes = new Map<Layer, Uint8ClampedArray>();
function palette(layer: Layer) {
  const cached = palettes.get(layer);
  if (cached) return cached;
  const c = colors[layer];
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < 256; i++) {
    const f = (i / 255) * (c.length - 1);
    const k = Math.min(c.length - 2, Math.floor(f));
    ctx.fillStyle = `color-mix(in oklab, ${c[k]}, ${c[k + 1]} ${(f - k) * 100}%)`;
    ctx.fillRect(i, 0, 1, 1);
  }
  const ramp = ctx.getImageData(0, 0, 256, 1).data;
  palettes.set(layer, ramp);
  return ramp;
}
function background(c: Cell, layer: Layer, previous?: Cell) {
  switch (layer) {
    case "temperature":
      return c[0];
    case "change":
      return previous ? c[0] - previous[0] : null;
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

export const period = 4;
export type Trail = { path: [number, number][]; times: number[] };
function trails(tile: Tile, wind: Float32Array) {
  const steps = resolution(tile);
  const lines: Trail[] = [];
  let seed = 1 + tile.x * 113 + tile.y * 313;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const count = tile.n === 1 ? 440 : 580;
  for (let i = 0; i < count; i++) {
    let u = random(),
      v = random();
    const phase = random() * period;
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
  const [min, max] = ranges[layer];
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
    const modelValue = cell ? background(cell, layer, baseline?.[i]) : null;
    if (!weight && modelValue == null) continue;
    const sample = weight ? scalar / weight : 0;
    const val =
      modelValue == null
        ? sample
        : modelValue * (1 - coverage) + sample * coverage;
    const t = Math.max(0, Math.min(1, (val - min) / (max - min)));
    const offset = Math.round(t * 255) * 4;
    for (let j = 0; j < 3; j++) pixels.data[i * 4 + j] = ramp[offset + j];
    pixels.data[i * 4 + 3] =
      ramp[offset + 3] * (modelValue == null ? coverage : 1);
  }
  ctx.putImageData(pixels, 0, 0);
  return {
    key: tile.key,
    image,
    bounds,
    lines: particles ? trails(tile, wind) : [],
  };
}
