import { t, language } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import MapLibre, {
  ScaleControl,
  useControl,
  type MapMouseEvent,
} from "react-map-gl/maplibre";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { BitmapLayer } from "@deck.gl/layers";
import { TripsLayer } from "@deck.gl/geo-layers";
import { Areas } from "./Areas";
import { projectSites, captions, hitSite, siteLayers } from "./mapSites";
import {
  Plus,
  Minus,
  LocateFixed,
  Layers,
  Wind,
  RadioTower,
  CloudRain,
  Thermometer,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cityZoom, type useCamera } from "./camera";
import { field, gradient, period, type Trail } from "./field";
import { ranges, units, type Layer, type Point } from "./weather";
import type { Tile } from "./tiles";
import { basemap, mockBasemap } from "./basemap";
import { timing, useReducedMotion } from "./motion";
import "maplibre-gl/dist/maplibre-gl.css";

type Props = {
  simulation: boolean;
  controls: ReturnType<typeof useCamera>;
  points: Point[];
  selected?: Point;
  select: (p: Point) => void;
  layer: Layer;
  setLayer: (layer: Layer) => void;
  tiles: Tile[];
  isLoading: boolean;
  waitingForModel: boolean;
};

const layers = [
  ["temperature", "Temperatura", Thermometer],
  ["rain", "Opady", CloudRain],
  ["change", "Zmiana", TrendingUp],
  ["windSpeed", "Wiatr", Wind],
] as const;

type Surface = ReturnType<typeof field>[];
function images(grids: Surface, slot: number) {
  return grids.map(
    (g) =>
      new BitmapLayer({
        id: `field-${slot}-${g.key}`,
        image: g.image,
        bounds: g.bounds,
      }),
  );
}

function Overlay(
  props: Props & {
    wind: boolean;
    sites: ReturnType<typeof siteLayers>;
    colors: boolean;
  },
) {
  const overlay = useControl(
    () =>
      new MapboxOverlay({
        interleaved: false,
        useDevicePixels: Math.min(devicePixelRatio, 2),
        layers: [],
      }),
  );
  useEffect(() => {
    props.controls.sync();
    props.controls.map.current?.getMap().touchZoomRotate.disableRotation();
  }, []);
  const reduced = useReducedMotion();
  const { points, tiles, wind, sites, colors, layer } = props;
  // Keep the last complete field until the model matches the new sensor frame.
  const previous = useRef<Surface>([]);
  const grids = useMemo(
    () =>
      props.waitingForModel
        ? previous.current
        : tiles.map((t) => field(t, points, layer, wind)),
    [tiles, points, layer, wind, props.waitingForModel],
  );
  useEffect(() => {
    previous.current = grids;
  }, [grids]);
  const flow = useMemo(
    () =>
      new TripsLayer<Trail>({
        id: "wind",
        data: grids.flatMap((g) => g.lines),
        getPath: (d) => d.path,
        getTimestamps: (d) => d.times,
        widthUnits: "pixels",
        getWidth: 1.35,
        getColor: [255, 255, 255, 205],
        trailLength: 0.55,
        capRounded: true,
      }),
    [grids],
  );
  // Use two reusable texture slots and the same clock for fades and wind.
  // Panning and picking during a transition leave the current blend intact.
  const blend = useRef({
    grids: [] as Surface,
    slot: 0,
    since: 0,
    front: [] as BitmapLayer[],
    back: [] as BitmapLayer[],
    alpha: 0,
    previous: 0,
  });
  useEffect(() => {
    const state = blend.current;
    const alpha = colors
      ? props.waitingForModel
        ? state.alpha
        : layer === "rain"
          ? 0.74
          : 0.51
      : 0;
    if (grids !== state.grids || alpha !== state.alpha) {
      state.since = performance.now();
      state.back = state.front;
      state.previous = state.alpha;
      state.slot = 1 - state.slot;
      state.front = images(grids, state.slot);
      state.grids = grids;
      state.alpha = alpha;
    }
    const animateWind = wind && grids.some((g) => g.lines.length);
    const steady = state.front.map((b) => b.clone({ opacity: alpha ** 2.2 }));
    let frame = 0,
      last = -Infinity;
    function draw(now: number) {
      const t =
        reduced || !state.back.length
          ? 1
          : Math.min(1, Math.max(0, (now - state.since) / timing.field));
      if (animateWind || t < 1) frame = requestAnimationFrame(draw);
      if (now - last < 30 && t < 1) return;
      if (now - last < 30 && animateWind && !state.back.length) return;
      last = now;
      const front = alpha * t;
      // Account for alpha compositing and deck.gl's opacity gamma.
      const back = (state.previous * (1 - t)) / (1 - front);
      if (t === 1) state.back = [];
      overlay.setProps({
        layers: [
          back > 0 && state.back.map((b) => b.clone({ opacity: back ** 2.2 })),
          front > 0 &&
            (t === 1
              ? steady
              : state.front.map((b) => b.clone({ opacity: front ** 2.2 }))),
          animateWind && flow.clone({ currentTime: (now / 1000) % period }),
          sites,
        ],
      });
    }
    draw(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [
    overlay,
    flow,
    grids,
    sites,
    colors,
    layer,
    wind,
    reduced,
    props.waitingForModel,
  ]);
  return null;
}

function Legend({ layer }: { layer: Layer }) {
  const [lo, hi] = ranges[layer];
  const title =
    layer === "change"
      ? "Zmiana temperatury"
      : layer === "windSpeed"
        ? "Prędkość wiatru"
        : layers.find(([id]) => id === layer)![1];
  return (
    <div className="legend surface">
      <div className="flex justify-between">
        <strong>{t(title)}</strong>
        <span>{units[layer]}</span>
      </div>
      <div className="scale" style={{ background: gradient(layer) }} />
      <div className="flex justify-between">
        {Array.from({ length: layer === "temperature" ? 8 : 5 }, (_, i) => {
          const v = lo + (i * (hi - lo)) / (layer === "temperature" ? 7 : 4);
          return (
            <span key={i}>
              {v
                .toLocaleString(language, { maximumFractionDigits: 1 })
                .replace("-", "−")}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function WeatherMap(props: Props) {
  const { controls, isLoading, layer } = props;
  const style = useMemo(
    () => (props.simulation ? mockBasemap : basemap(language)),
    [props.simulation, language],
  );
  const { map, camera, move, sync } = controls;
  const reduced = useReducedMotion();
  const [wind, setWind] = useState(!reduced);
  useEffect(() => {
    if (reduced) setWind(false);
  }, [reduced]);
  const [stations, setStations] = useState(true);
  const [colors, setColors] = useState(true);
  const [baseError, setBaseError] = useState(false);
  const [hovered, hover] = useState<string>();
  const selected = props.selected?.path;
  const local = camera.zoom >= cityZoom;
  const index = useMemo(
    () => new Map(props.points.map((p) => [p.path, p])),
    [props.points],
  );
  const dots = useMemo(
    () => (stations ? projectSites(props.points, camera, layer) : []),
    [stations, props.points, camera, layer, language],
  );
  const labels = useMemo(
    () => captions(dots, camera, selected, hovered),
    [dots, camera, selected, hovered],
  );
  const sites = useMemo(
    () => (stations ? siteLayers(dots, labels, camera, selected, hovered) : []),
    [stations, dots, labels, camera, selected, hovered],
  );
  function target(e: MapMouseEvent) {
    const { x, y } = e.point;
    const site = hitSite(
      x,
      y,
      dots,
      labels,
      matchMedia("(pointer: coarse)").matches ? 16 : 9,
    );
    if (site) return site;
    const layers = local
      ? ["cities-area", "countries-area"]
      : ["countries-area"];
    const available = layers.filter((id) => e.target.getLayer(id));
    if (!available.length) return;
    for (const f of e.target.queryRenderedFeatures(e.point, {
      layers: available,
    })) {
      const p = index.get(f.properties.path);
      if (p) return p;
    }
  }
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
        data-selected={selected}
        data-hovered={hovered}
        data-tiles={props.tiles.length}
      >
        <MapLibre
          ref={map}
          initialViewState={{
            longitude: camera.lon,
            latitude: camera.lat,
            zoom: camera.zoom,
          }}
          mapStyle={style}
          attributionControl={{ compact: true }}
          maxZoom={20}
          minZoom={0}
          maxPitch={0}
          dragRotate={false}
          touchPitch={false}
          pitchWithRotate={false}
          onLoad={sync}
          onSourceData={(e) => {
            if (e.sourceId === "planet" && e.tile) setBaseError(false);
          }}
          onError={(e) => {
            if ("sourceId" in e && e.sourceId === "planet") setBaseError(true);
          }}
          cursor={hovered ? "pointer" : undefined}
          onMouseMove={(e) => {
            if (!e.target.isMoving()) hover(target(e)?.path);
          }}
          onMouseOut={() => hover(undefined)}
          onClick={(e) => {
            const p = target(e);
            if (p) props.select(p);
          }}
          onMoveStart={() => hover(undefined)}
          onMove={move}
          onMoveEnd={sync}
          onResize={sync}
        >
          <ScaleControl position="bottom-right" unit="metric" />
          <Areas
            mock={props.simulation}
            selected={selected}
            hovered={hovered}
          />
          {local && (
            <Areas
              mock={props.simulation}
              localZoom={camera.zoom}
              selected={selected}
              hovered={hovered}
            />
          )}
          <Overlay {...props} wind={wind} sites={sites} colors={colors} />
        </MapLibre>
        {baseError && (
          <span className="base-error surface" role="status">
            {t("Nie udało się wczytać mapy bazowej.")}
          </span>
        )}
        {isLoading && (
          <div
            role="status"
            className="loading-map"
            aria-label={t("Pobieranie danych")}
          />
        )}
      </div>
      <div
        className="layers surface"
        role="group"
        aria-label={t("Warstwa pogodowa")}
      >
        {layers.map(([id, text, Icon]) => (
          <Button
            size="sm"
            key={id}
            variant={id === layer ? "active" : "ghost"}
            aria-pressed={id === layer}
            onClick={() => props.setLayer(id)}
          >
            <Icon />
            {t(text)}
          </Button>
        ))}
      </div>
      <div className="map-tools">
        <div className="surface">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Przybliż")}
            disabled={camera.zoom >= 20}
            onClick={() => map.current?.zoomIn()}
          >
            <Plus />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Oddal")}
            disabled={camera.zoom <= 0}
            onClick={() => map.current?.zoomOut()}
          >
            <Minus />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Cała Polska")}
            onClick={() => controls.home("poland")}
          >
            <LocateFixed />
          </Button>
        </div>
        <div className="surface">
          {toggles.map(([title, Icon, on, set]) => (
            <Button
              key={title}
              size="icon"
              variant={on ? "active" : "ghost"}
              aria-label={t(title)}
              aria-pressed={on}
              onClick={() => set(!on)}
            >
              <Icon />
            </Button>
          ))}
        </div>
      </div>
      {colors && <Legend layer={layer} />}
    </div>
  );
}
