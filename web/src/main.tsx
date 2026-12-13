import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChevronRight,
  CloudRain,
  Globe2,
  CloudSun,
  LogOut,
  Mouse,
  RefreshCw,
  Thermometer,
  TrendingUp,
  Wind,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { connect, type Session } from "./session";
import {
  clock,
  label,
  levelOf,
  number,
  scale,
  type Layer,
  type Point,
} from "./weather";
import { Details } from "./Details";
import { WeatherMap } from "./Map";
import { Timeline } from "./Timeline";
import { useCamera, levelZoom, overviewZoom, wrap } from "./camera";
import { useTiles, centerSample } from "./tiles";
import { useWeather } from "./useWeather";
import "@fontsource-variable/inter";
import "./style.css";

const layers = [
  ["temperature", "Temperatura", Thermometer],
  ["rain", "Opady", CloudRain],
  ["change", "Zmiana", TrendingUp],
  ["windSpeed", "Wiatr", Wind],
] as const;

function Skeleton() {
  return (
    <aside aria-busy="true" aria-label="Pobieranie pomiarów">
      {[24, 48, 20, 78, 126, 40, 40, 40, 40].map((h, i) => (
        <div
          key={i}
          style={{ height: h, width: i < 3 ? "65%" : "100%" }}
          className="skeleton mb-4"
        />
      ))}
    </aside>
  );
}

function App({ session }: { session: Session }) {
  const controls = useCamera();
  const [selection, select] = useState("@PL");
  const [time, seek] = useState<number | null>(null);
  const [minutes, setMinutes] = useState(60);
  const [layer, setLayer] = useState<Layer>("temperature");
  const data = useWeather(session, controls.camera, time, minutes, selection);
  const { points, selected, parent, frames, at, isLoading } = data;
  const grid = useTiles(
    controls.camera,
    session.globalModel,
    at,
    layer === "change" ? data.times[0] : undefined,
  );
  const center = centerSample(grid.tiles, controls.camera);
  const { lon, lat } = controls.camera;
  const longitude = wrap(lon + 180, 360) - 180;
  const path = parent ? parent.split("/") : [];
  const depth = selected ? levelOf(selected.path) : 0;
  const siblings = points.filter((p) => p.parent === parent);
  function enter(p: Point) {
    const level = levelOf(p.path) + 1;
    if (level > 3) return;
    select("");
    controls.fly(levelZoom[level], p.current);
  }
  function choose(name: string) {
    const p = siblings.find((p) => p.name === name);
    if (!p) return;
    select(p.path);
    if (controls.camera.zoom > 0) controls.fly(controls.camera.zoom, p.current);
  }
  const warning = data.failed
    ? "Nie udało się odświeżyć danych."
    : grid.error
      ? "Nie udało się pobrać modelu globalnego."
      : !isLoading && !data.times.length
        ? "Oczekiwanie na pomiary…"
        : data.end && Date.now() - data.end > 180000
          ? "Brak nowych pomiarów."
          : null;
  return (
    <>
      <header>
        <div className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <CloudSun className="size-8 text-teal-300" />
          WeatherIoT
        </div>
        <div className="ml-auto flex items-center gap-2 text-[13px] text-slate-300">
          <i className={warning ? "bg-amber-400" : "bg-teal-300"} />
          {session.simulation ? "Symulacja" : "AWS"}
          {data.total != null && !data.next && !data.page && (
            <span className="hidden sm:inline">
              {" "}
              · Stacje {data.total.toLocaleString("pl-PL")}
            </span>
          )}
          {!!data.end && (
            <span className="ml-2 border-l border-white/15 pl-4">
              {clock(data.end)}
            </span>
          )}
          <Button
            size="icon"
            variant="ghost"
            aria-label="Odśwież"
            onClick={data.reload}
          >
            <RefreshCw className={data.refreshing ? "animate-spin" : ""} />
          </Button>
          {session.logout && (
            <Button
              size="icon"
              variant="ghost"
              aria-label="Wyloguj"
              onClick={session.logout}
            >
              <LogOut />
            </Button>
          )}
        </div>
      </header>
      <main>
        <section>
          <div className="toolbar">
            <nav aria-label="Poziom mapy">
              <button
                className="cursor-pointer text-teal-200 flex items-center gap-1.5"
                onClick={() => {
                  select("");
                  controls.home("world");
                }}
              >
                <Globe2 size={16} />
                Świat
              </button>
              {["Europa", ...path].map((s, i) => (
                <div className="flex items-center" key={i}>
                  <ChevronRight className="mx-1 size-4 text-slate-500" />
                  <button
                    className={
                      path.length === i && selected
                        ? "text-white"
                        : "cursor-pointer text-slate-400 hover:text-teal-200"
                    }
                    onClick={() => {
                      select(path.slice(0, i + 1).join("/"));
                      if (i === 0) controls.home();
                      else
                        controls.fly(
                          levelZoom[i - Number(path[0].startsWith("@"))],
                          selected?.current,
                        );
                    }}
                  >
                    {label(s)}
                  </button>
                </div>
              ))}
            </nav>
            <div className="panel flex p-1">
              {layers.map(([id, text, Icon]) => (
                <Button
                  size="sm"
                  key={id}
                  variant={id === layer ? "active" : "ghost"}
                  aria-pressed={id === layer}
                  onClick={() => setLayer(id)}
                >
                  <Icon />
                  {text}
                </Button>
              ))}
            </div>
          </div>
          {warning && (
            <div role="alert" className="text-center text-sm text-amber-300">
              {warning}
            </div>
          )}
          <WeatherMap
            controls={controls}
            points={points}
            selected={selected}
            layer={layer}
            tiles={grid.tiles}
            range={scale(layer, selected ? frames : [], controls.camera.zoom)}
            select={(p) => select(p.path)}
            isLoading={isLoading || grid.loading}
          />
          {data.times.length ? (
            <Timeline
              times={data.times}
              at={at}
              live={time === null}
              seek={seek}
              minutes={minutes}
              setMinutes={setMinutes}
            />
          ) : (
            <div className="timeline skeleton" />
          )}
          <footer>
            <span className="flex items-center gap-1.5">
              <Mouse size={14} /> Przewiń, aby zmienić skalę · Przeciągnij, aby
              przesunąć
            </span>
            {data.next || data.page ? (
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!data.page}
                  onClick={() => data.setPage(data.page - 1)}
                >
                  Wstecz
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!data.next}
                  onClick={() => data.setPage(data.next!)}
                >
                  Dalej
                </Button>
              </div>
            ) : (
              <span>
                {session.globalModel
                  ? "Model globalny · Symulacja"
                  : "Stacje IoT"}{" "}
                · GeoNames CC BY 4.0
              </span>
            )}
          </footer>
        </section>
        {isLoading ? (
          <Skeleton />
        ) : selected ? (
          <Details
            points={siblings}
            selected={selected}
            select={choose}
            enter={() => enter(selected)}
            frames={frames}
            at={at}
            seek={seek}
            depth={depth}
          />
        ) : (
          <aside>
            <div className="eyebrow">
              {session.globalModel
                ? "Model globalny · Symulacja"
                : "Widok mapy"}
            </div>
            <h1 className="mt-3 text-xl font-medium">
              {Math.abs(lat).toFixed(2)}° {lat < 0 ? "S" : "N"} ·{" "}
              {Math.abs(longitude).toFixed(2)}° {longitude < 0 ? "W" : "E"}
            </h1>
            {center && (
              <>
                <p className="mt-2 text-sm text-slate-400">
                  Środek mapy · {clock(at)}
                </p>
                <div className="reading mt-6">
                  {number(center[0])}
                  <sup>°C</sup>
                </div>
                <div className="metrics">
                  <div>
                    <Wind /> Wiatr{" "}
                    <b>{number(Math.hypot(center[1], center[2]))} km/h</b>
                  </div>
                  <div>
                    <CloudRain /> Opady <b>{number(center[3])} mm/h</b>
                  </div>
                </div>
              </>
            )}
            <p className="mt-6 text-sm text-slate-400">
              {controls.camera.zoom < overviewZoom
                ? "Przybliż mapę lub wybierz punkt, aby zobaczyć pomiary stacji IoT."
                : "Brak pomiarów stacji IoT w tym widoku."}
            </p>
            <Button className="mt-4" onClick={() => controls.home()}>
              Pokaż Europę
            </Button>
          </aside>
        )}
      </main>
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
root.render(
  <main>
    <section>
      <div className="m-4 h-full skeleton" />
    </section>
    <Skeleton />
  </main>,
);
connect()
  .then((session) => root.render(<App session={session} />))
  .catch(() =>
    root.render(
      <p className="p-8">
        Nie udało się otworzyć sesji.{" "}
        <a className="underline" href="/">
          Spróbuj ponownie
        </a>
      </p>,
    ),
  );
