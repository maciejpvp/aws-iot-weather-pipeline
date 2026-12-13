import { useEffect, useMemo, useState } from "react";
import MapLibre, { useControl } from "react-map-gl/maplibre";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { BitmapLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { TripsLayer } from "@deck.gl/geo-layers";
import type { PickingInfo } from "@deck.gl/core";
import {
  Plus,
  Minus,
  LocateFixed,
  Layers,
  Wind,
  RadioTower,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { overviewZoom, projection, type useCamera } from "./camera";
import { field, gradient, period, type Trail } from "./field";
import { label, number, units, value, type Layer, type Point } from "./weather";
import type { Tile } from "./tiles";
import "maplibre-gl/dist/maplibre-gl.css";

type Props = {
  controls: ReturnType<typeof useCamera>;
  points: Point[];
  selected?: Point;
  select: (p: Point) => void;
  layer: Layer;
  tiles: Tile[];
  range: [number, number];
  isLoading: boolean;
};

function markers({ points, controls, selected, select, layer }: Props) {
  const { camera } = controls;
  const { project } = projection(camera);
  const position = (p: Point): [number, number] => [
    p.current.lon,
    p.current.lat,
  ];
  const onClick = ({ object }: PickingInfo<Point>) => {
    if (object) select(object);
  };
  const chosen = (p: Point) => p.path === selected?.path;
  const labels: Point[] = [];
  const placed: number[][] = [];
  const compact = camera.width < 600;
  const sorted = points
    .slice()
    .sort(
      (a, b) =>
        Number(chosen(b)) - Number(chosen(a)) ||
        b.current.count - a.current.count,
    );
  for (const point of sorted) {
    if (camera.zoom < overviewZoom && !chosen(point)) continue;
    const [x, y] = project(...position(point));
    if (x < 0 || x > camera.width || y < 0 || y > camera.height) continue;
    const margin = (label(point.name).length + 9) * (compact ? 2.8 : 3.4);
    if (
      !chosen(point) &&
      (x < margin ||
        x > camera.width - margin ||
        y < (compact ? 82 : 36) ||
        y > camera.height - (compact ? 72 : 22))
    )
      continue;
    if (
      placed.some(
        ([u, v]) =>
          Math.abs(u - x) < (compact ? 99 : 129) && Math.abs(v - y) < 46,
      )
    )
      continue;
    placed.push([x, y]);
    labels.push(point);
  }
  return [
    new ScatterplotLayer<Point>({
      id: "sites",
      data: sorted.reverse(),
      pickable: true,
      onClick,
      getPosition: position,
      radiusUnits: "pixels",
      getRadius: (p) =>
        chosen(p) ? 7 : camera.zoom < overviewZoom ? 2.5 : 4.5,
      getFillColor: (p) => (chosen(p) ? [45, 255, 215] : [16, 38, 57]),
      stroked: true,
      getLineColor: [255, 255, 255],
      getLineWidth: 1.6,
      lineWidthUnits: "pixels",
    }),
    labels.length > 0 &&
      new TextLayer<Point>({
        id: "readings",
        data: labels,
        pickable: true,
        onClick,
        getPosition: position,
        getText: (p) => {
          const v = value(p, layer);
          const suffix =
            layer === "rain" ? " mm/h" : layer === "windSpeed" ? " km/h" : "°";
          return label(p.name) + "  " + (v == null ? "—" : number(v) + suffix);
        },
        characterSet: "auto",
        fontFamily: "Arial, sans-serif",
        fontWeight: 600,
        getSize: compact ? 10 : 12,
        getPixelOffset: [0, -22],
        getColor: (p) => (chosen(p) ? [7, 29, 39] : [255, 255, 255]),
        background: true,
        getBackgroundColor: (p) =>
          chosen(p) ? [111, 255, 227, 255] : [7, 24, 40, 218],
        backgroundPadding: [6, 5],
        backgroundBorderRadius: 5,
      }),
  ];
}

function Overlay(
  props: Props & { wind: boolean; stations: boolean; colors: boolean },
) {
  const overlay = useControl(
    () =>
      new MapboxOverlay({ interleaved: false, useDevicePixels: 1, layers: [] }),
  );
  useEffect(() => {
    // Measure the actual map before requesting the first weather grids.
    props.controls.sync();
    const base = props.controls.map.current?.getMap();
    if (!base) return;
    base.touchZoomRotate.disableRotation();
    // Some releases of the dark style reference a missing town sprite.
    const handler = base.on("styleimagemissing", ({ id }) => {
      if (id !== "circle-11" || base.hasImage(id)) return;
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.fillStyle = "#a5b4c3";
      ctx.beginPath();
      ctx.arc(5.5, 5.5, 2, 0, Math.PI * 2);
      ctx.fill();
      base.addImage(id, ctx.getImageData(0, 0, 11, 11));
    });
    return () => handler.unsubscribe();
  }, []);
  const { points, tiles, wind, stations, colors, layer } = props;
  const [lo, hi] = props.range;
  const grids = useMemo(
    () => tiles.map((t) => field(t, points, layer, wind, [lo, hi])),
    [tiles, points, layer, wind, lo, hi],
  );
  const bitmaps = useMemo(
    () =>
      grids.map(
        (g) =>
          new BitmapLayer({
            id: "field-" + g.key,
            visible: colors,
            image: g.image,
            bounds: g.bounds,
            opacity: layer === "rain" ? 0.74 : 0.55,
          }),
      ),
    [grids, layer, colors],
  );
  const flow = useMemo(
    () =>
      new TripsLayer<Trail>({
        id: "wind",
        data: grids.flatMap((g) => g.lines),
        getPath: (d) => d.path,
        getTimestamps: (d) => d.times,
        widthUnits: "pixels",
        getWidth: 1.35,
        getColor: [255, 255, 255, 185],
        trailLength: 0.39,
        capRounded: true,
      }),
    [grids],
  );
  useEffect(() => {
    const sites = stations && points.length ? markers(props) : [];
    const animate = wind && grids.some((grid) => grid.lines.length > 0);
    let frame = 0;
    let last = -Infinity;
    function draw(now: number) {
      if (animate) frame = requestAnimationFrame(draw);
      if (now - last < 30) return;
      last = now;
      overlay.setProps({
        layers: [
          bitmaps,
          animate && flow.clone({ currentTime: (now / 1000) % period }),
          sites,
        ],
      });
    }
    draw(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [
    overlay,
    flow,
    bitmaps,
    colors,
    wind,
    stations,
    props.controls.camera,
    props.selected?.path,
  ]);
  return null;
}

export function WeatherMap(props: Props) {
  const { controls, isLoading, layer } = props;
  const { map, camera, move, sync } = controls;
  const [wind, setWind] = useState(
    () => !matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [stations, setStations] = useState(true);
  const [colors, setColors] = useState(true);
  const [baseError, setBaseError] = useState(false);
  const [lo, hi] = props.range;
  const toggles = [
    ["Kolory warstwy", Layers, colors, setColors],
    ["Cząsteczki wiatru", Wind, wind, setWind],
    ["Stacje IoT", RadioTower, stations, setStations],
  ] as const;
  return (
    <div className="map-area">
      <div
        className="map-view"
        data-zoom={camera.zoom.toFixed(2)}
        data-lon={camera.lon}
        data-tiles={props.tiles.length}
      >
        <MapLibre
          ref={map}
          initialViewState={{
            longitude: camera.lon,
            latitude: camera.lat,
            zoom: camera.zoom,
          }}
          mapStyle="https://tiles.openfreemap.org/styles/dark"
          attributionControl={{ compact: true }}
          maxZoom={20}
          minZoom={0}
          maxPitch={0}
          dragRotate={false}
          touchPitch={false}
          pitchWithRotate={false}
          onLoad={() => {
            sync();
            setBaseError(false);
          }}
          onError={() => {
            if (!map.current?.getStyle()?.layers?.length) setBaseError(true);
          }}
          onMove={move}
          onMoveEnd={sync}
          onResize={sync}
        >
          <Overlay {...props} wind={wind} stations={stations} colors={colors} />
        </MapLibre>
        {baseError && (
          <span className="absolute left-3 top-14 panel p-2 text-xs">
            Nie udało się wczytać mapy bazowej.
          </span>
        )}
        {isLoading && (
          <div
            role="status"
            className="loading-map"
            aria-label="Pobieranie danych"
          >
            <i className="skeleton" />
          </div>
        )}
      </div>
      <div className="map-tools absolute top-3 right-4 flex flex-col gap-1 panel p-1 z-10">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Przybliż"
          disabled={camera.zoom >= 20}
          onClick={() => map.current?.zoomIn()}
        >
          <Plus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Oddal"
          disabled={camera.zoom <= 0}
          onClick={() => map.current?.zoomOut()}
        >
          <Minus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title="Cała Polska"
          aria-label="Cała Polska"
          onClick={() => controls.home("poland")}
        >
          <LocateFixed />
        </Button>
        {toggles.map(([title, Icon, on, set]) => (
          <Button
            key={title}
            size="icon"
            variant={on ? "active" : "ghost"}
            title={title}
            aria-label={title}
            aria-pressed={on}
            onClick={() => set(!on)}
          >
            <Icon />
          </Button>
        ))}
      </div>
      {colors && (
        <div className="legend panel">
          <div
            className="h-1.5 rounded-full"
            style={{ background: gradient(layer) }}
          />
          <div className="flex justify-between pt-1.5">
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <span key={t}>
                {(lo + t * (hi - lo)).toLocaleString("pl-PL", {
                  maximumFractionDigits: 1,
                })}
                {t === 1 ? " " + units[layer] : ""}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
