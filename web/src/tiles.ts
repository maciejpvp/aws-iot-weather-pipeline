import { useMemo } from "react";
import { mercX, mercY, wrap, type Camera } from "./camera";

export type Tile = { key: string; x: number; y: number; n: number };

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

// Stable tile identities avoid rebuilding the field on every camera move.
export function useTiles(camera: Camera, enabled: boolean) {
  const keys = enabled && camera.width && camera.height ? visible(camera) : "";
  return useMemo(
    () =>
      keys
        ? keys.split(",").map((key) => {
            const [z, x, y] = key.split("/").map(Number);
            return { key, x, y, n: 2 ** z };
          })
        : [],
    [keys],
  );
}
