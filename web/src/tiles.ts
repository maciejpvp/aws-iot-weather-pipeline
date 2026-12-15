import { useEffect, useRef, useState } from "react";
import { mercX, mercY, wrap, type Camera } from "./camera";

export type Cell = [number, number, number, number];
export type Tile = {
  key: string;
  z: number;
  x: number;
  y: number;
  n: number;
  model?: Cell[];
  baseline?: Cell[];
};
// Derive the resolution from the square grid, including its outer edges.
export function resolution(tile: Tile) {
  return tile.model ? Math.sqrt(tile.model.length) - 1 : 48;
}

// A weather grid spans multiple vector tiles. Keep the same key on either
// side of a world wrap and never request an invisible row beyond the poles.
function visible(camera: Camera) {
  const z = Math.max(0, Math.floor(camera.zoom) - 1);
  const n = 2 ** z;
  const pixels = 512 * 2 ** (camera.zoom - z);
  const cx = mercX(camera.lon) * n,
    cy = mercY(camera.lat) * n;
  const dx = camera.width / (2 * pixels),
    dy = camera.height / (2 * pixels);
  const keys = new Set<string>();
  for (
    let y = Math.max(0, Math.floor(cy - dy));
    y < Math.min(n, cy + dy);
    y++
  ) {
    for (let x = Math.floor(cx - dx); x < cx + dx; x++) {
      keys.add([z, wrap(x, n), y].join("/"));
    }
  }
  return [...keys].sort().join(",");
}

export function useTiles(
  camera: Camera,
  model: boolean,
  at: number,
  baseline?: number,
) {
  const cache = useRef(new Map<string, Cell[]>());
  const [{ tiles, observation, start }, setTiles] = useState<{
    tiles: Tile[];
    observation: number;
    start?: number;
  }>({ tiles: [], observation: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const keys = camera.width && camera.height ? visible(camera) : "";
  useEffect(() => {
    if (!at || !keys) {
      setError(false);
      setTiles({ tiles: [], observation: 0 });
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const store = cache.current;
    const descriptors = keys.split(",").map((key) => {
      const [z, x, y] = key.split("/").map(Number);
      return { key, z, x, y, n: 2 ** z };
    });
    if (!model) {
      setTiles({ tiles: descriptors, observation: at, start: baseline });
      return;
    }
    async function load(tile: Tile, time: number) {
      const key = tile.key + "@" + time;
      const hit = store.get(key);
      if (hit) return hit;
      const { z, x, y } = tile;
      const response = await fetch(
        `/api/field?z=${z}&x=${x}&y=${y}&at=${time}`,
        { signal },
      );
      if (!response.ok) throw new Error("Tile unavailable");
      const cells: Cell[] = await response.json();
      if (
        !Array.isArray(cells) ||
        cells.length < 4 ||
        !Number.isInteger(Math.sqrt(cells.length))
      )
        throw new Error("Invalid grid");
      store.set(key, cells);
      // Bound memory even when playing back the larger world tiles.
      let samples = 0;
      for (const grid of store.values()) samples += grid.length;
      while (samples > 180000) {
        const [old, grid] = store.entries().next().value!;
        store.delete(old);
        samples -= grid.length;
      }
      return cells;
    }
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const ready = await Promise.all(
          descriptors.map(async (tile) => {
            const current = load(tile, at);
            const [grid, start] = await Promise.all([
              current,
              baseline === at
                ? current
                : baseline
                  ? load(tile, baseline)
                  : undefined,
            ]);
            return { ...tile, model: grid, baseline: start };
          }),
        );
        if (!signal.aborted) {
          setTiles({ tiles: ready, observation: at, start: baseline });
          setError(false);
        }
      } catch {
        if (!signal.aborted) {
          setTiles({ tiles: descriptors, observation: at, start: baseline });
          setError(true);
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, 45);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [keys, model, at, baseline, retry]);
  return {
    tiles,
    observation,
    loading,
    error,
    retry: () => setRetry((n) => n + 1),
    waiting:
      model &&
      !!at &&
      (at !== observation || (!!baseline && start !== baseline)),
  };
}

export function centerSample(tiles: Tile[], camera: Camera) {
  for (const tile of tiles) {
    const { model, x, y, n } = tile;
    const steps = resolution(tile);
    const u = wrap(mercX(camera.lon) * n, n) - x,
      v = mercY(camera.lat) * n - y;
    if (model && u >= 0 && u <= 1 && v >= 0 && v <= 1)
      return model[Math.round(v * steps) * (steps + 1) + Math.round(u * steps)];
  }
}
