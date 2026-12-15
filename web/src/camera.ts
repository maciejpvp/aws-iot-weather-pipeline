import { useEffect, useRef, useState } from "react";
import type { MapRef } from "react-map-gl/maplibre";

export type Camera = {
  lon: number;
  lat: number;
  zoom: number;
  width: number;
  height: number;
};
export const levelZoom = [5.65, 11.1, 13.55, 16.2];
export const overviewZoom = 1.5;
export const cityZoom = 4.65;
export const europe = {
  lon: 16.5,
  lat: 55.3,
  zoom: innerWidth < 800 ? 2.4 : innerWidth < 1240 ? 2.8 : 3.15,
};
export const wrap = (v: number, period: number) =>
  v - period * Math.floor(v / period);
export const mercX = (lon: number) => (lon + 180) / 360;
export const mercY = (lat: number) =>
  (1 -
    Math.asinh(
      Math.tan(
        (Math.max(-85.051129, Math.min(85.051129, lat)) * Math.PI) / 180,
      ),
    ) /
      Math.PI) /
  2;
export const latitude = (v: number) =>
  (Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * 180) / Math.PI;

export function projection(c: Camera) {
  const size = 512 * 2 ** c.zoom;
  return {
    project: (lon: number, lat: number) => [
      c.width / 2 + ((wrap(lon - c.lon + 180, 360) - 180) / 360) * size,
      c.height / 2 + (mercY(lat) - mercY(c.lat)) * size,
    ],
  };
}

export function useCamera() {
  const map = useRef<MapRef>(null);
  const [camera, set] = useState<Camera>({
    ...europe,
    width: 0,
    height: 0,
  });
  const timer = useRef<number | undefined>(undefined);
  function sync() {
    clearTimeout(timer.current);
    timer.current = undefined;
    const m = map.current;
    if (!m) return;
    const { lng, lat } = m.getCenter();
    const container = m.getContainer();
    set({
      lon: lng,
      lat,
      zoom: m.getZoom(),
      width: container.clientWidth,
      height: container.clientHeight,
    });
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  // MapLibre owns the animation. React only needs periodic viewport snapshots.
  function move() {
    timer.current ??= window.setTimeout(sync, 90);
  }
  function fly(zoom: number, point?: { lon: number; lat: number }) {
    map.current?.easeTo({
      zoom,
      center: point ? [point.lon, point.lat] : undefined,
      duration: 550,
    });
  }
  function home(view: "world" | "europe" | "poland" = "europe") {
    if (view === "europe") fly(europe.zoom, europe);
    else if (view === "poland") fly(5.15, { lon: 19.2, lat: 52.14 });
    else
      map.current?.fitBounds(
        [
          [-175, -68],
          [175, 78],
        ],
        { padding: 8, duration: 750 },
      );
  }
  return { map, camera, move, sync, fly, home };
}
