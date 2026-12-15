import sizes from "../areas/city-sizes.json";
import { mercY } from "./camera";

// Each entry stores the equivalent diameter of the largest polygon at
// Mercator zoom 0 and the northern extent of the administrative boundary.
const extents: Record<string, number[]> = sizes;

export function citySize(path: string | undefined, zoom: number) {
  const extent = path && extents[path];
  if (!extent) return;
  const [diameter, north] = extent;
  const pixels = diameter * 2 ** zoom;
  return {
    opacity: Math.min(1, Math.max(0, (pixels - 28) / 20)),
    // At intermediate scales the caption would straddle the outline.
    // Keep it just outside until there's room for both lines inside.
    captionOffset(lat: number) {
      const top = (mercY(lat) - mercY(north)) * 512 * 2 ** zoom;
      return pixels > 28 && top < 60 ? Math.max(26, top + 22) : 26;
    },
  };
}
