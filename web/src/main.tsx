import { t, useLanguage, setLanguage } from "./i18n";
import "@fontsource-variable/inter";
import "./style.css";
import { useTheme } from "./useTheme";
import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import {
  Moon,
  Sun,
  ChevronRight,
  ChevronUp,
  Clock3,
  CloudRain,
  Globe2,
  LogOut,
  RefreshCw,
  Wind,
  CircleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { connect, type Session } from "./session";
import {
  formatNumber,
  clock,
  label,
  levelOf,
  type Layer,
  type Point,
} from "./weather";
import { Details, Metric } from "./Details";
import { WeatherMap } from "./Map";
import { Timeline } from "./Timeline";
import { useCamera, levelZoom, overviewZoom, wrap, europe } from "./camera";
import { useTiles, centerSample } from "./tiles";
import { useWeather } from "./useWeather";
import { AnimatedNumber } from "./motion";
import symbol from "./isobars.svg";

function Brand() {
  return (
    <div className="brand">
      <img src={symbol} alt="" width="36" height="36" />
      <span>Open Weather</span>
    </div>
  );
}

function App({ session }: { session: Session }) {
  const language = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const controls = useCamera();
  const [selection, select] = useState("@PL");
  const [minutes, setMinutes] = useState(60);
  const [layer, setLayer] = useState<Layer>("temperature");
  const [collapsed, collapse] = useState(false);
  const data = useWeather(session, controls.camera, minutes, selection);
  const { points, selected, parent, frames, at, isLoading, times, seek } = data;
  const grid = useTiles(
    controls.camera,
    session.globalModel,
    at,
    layer === "change" ? times[0] : undefined,
  );
  function reload() {
    data.reload();
    if (grid.error) grid.retry();
  }
  const center = centerSample(grid.tiles, controls.camera);
  const { lon, lat, zoom } = controls.camera;
  const longitude = wrap(lon + 180, 360) - 180;
  const path = selected?.path.split("/") ?? [];
  const navigation = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = navigation.current!;
    nav.scrollLeft = nav.scrollWidth;
  }, [selected?.path, language]);
  const siblings = points.filter((p) => p.parent === parent);
  function enter(p: Point) {
    const level = levelOf(p.path) + 1;
    select("");
    controls.fly(levelZoom[level], p.current);
  }
  function choose(p: Point) {
    select(p.path);
    if (zoom > 0) controls.fly(zoom, p.current);
  }
  const empty = !isLoading && !times.length;
  const warning = data.failed
    ? t("Brak połączenia z serwerem pomiarów.")
    : grid.error
      ? t("Nie udało się pobrać modelu globalnego.")
      : empty
        ? t("Oczekiwanie na pomiary…")
        : data.end && Date.now() - data.end > 180000
          ? t("Brak nowych pomiarów od ponad 3 minut.")
          : null;
  const world = zoom < overviewZoom;
  return (
    <>
      <header>
        <Brand />
        <nav ref={navigation} aria-label={t("Poziom mapy")}>
          <button
            aria-current={world ? "location" : undefined}
            onClick={() => {
              select("");
              controls.home("world");
            }}
          >
            <Globe2 size={16} />
            {t("Świat")}
          </button>
          <ChevronRight />
          <button
            aria-current={!world && !selected ? "location" : undefined}
            onClick={() => {
              select("");
              controls.home();
            }}
          >
            {t("Europa")}
          </button>
          {path.map((part, i) => {
            const id = path.slice(0, i + 1).join("/");
            const current = i === path.length - 1;
            return (
              <div key={id}>
                <ChevronRight />
                <button
                  aria-current={current ? "location" : undefined}
                  title={label(part)}
                  onClick={() => {
                    select(id);
                    controls.fly(
                      levelOf(id) < 0 ? europe.zoom : levelZoom[levelOf(id)],
                      selected?.current,
                    );
                  }}
                >
                  <span>{label(part)}</span>
                </button>
              </div>
            );
          })}
        </nav>
        <div className="global">
          <span
            className="latest"
            title={t("Ostatnia obserwacja · czas w Warszawie")}
          >
            <Clock3 />
            {data.end ? clock(data.end) : "—"}
          </span>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("Odśwież")}
            onClick={reload}
          >
            <RefreshCw className={data.refreshing ? "refreshing" : ""} />
          </Button>
          <div className="languages" role="group" aria-label={t("Język")}>
            {(["pl", "en"] as const).map((code) => (
              <button
                key={code}
                type="button"
                lang={code}
                title={code === "pl" ? "Polski" : "English"}
                aria-pressed={language === code}
                onClick={() => setLanguage(code)}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>
          <Button
            size="icon"
            variant="ghost"
            aria-label={
              theme === "light" ? t("Ciemny motyw") : t("Jasny motyw")
            }
            onClick={toggleTheme}
          >
            {theme === "light" ? <Moon /> : <Sun />}
          </Button>
          {session.logout && (
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("Wyloguj")}
              onClick={session.logout}
            >
              <LogOut />
            </Button>
          )}
        </div>
      </header>
      <main>
        <aside
          aria-label={t("Szczegóły lokalizacji")}
          aria-busy={isLoading}
          data-collapsed={collapsed}
        >
          <button
            className="sheet-toggle"
            aria-expanded={!collapsed}
            aria-controls="inspector"
            onClick={() => collapse(!collapsed)}
          >
            {collapsed && selected
              ? label(selected.name)
              : t("Szczegóły pomiaru")}
            {collapsed && selected && (
              <span>
                <AnimatedNumber value={selected.current.temperature} /> °C
              </span>
            )}
            <ChevronUp size={18} />
          </button>
          <div id="inspector">
            {selected ? (
              <Details
                points={siblings}
                selected={selected}
                select={choose}
                enter={() => enter(selected)}
                frames={frames}
                at={at}
                times={times}
                seek={seek}
              />
            ) : isLoading ? (
              <div
                className="placeholder"
                aria-label={t("Pobieranie pomiarów")}
              >
                {[16, 30, 16, 64, 20, 124, 32, 32, 32, 32, 32].map((h, i) => (
                  <div
                    key={i}
                    style={{ height: h, width: i < 4 ? "62%" : "100%" }}
                  />
                ))}
              </div>
            ) : (
              <div className="overview">
                <div className="context">
                  {session.globalModel ? t("Model globalny") : t("Widok mapy")}
                </div>
                <h1>
                  {formatNumber(Math.abs(lat), 2)}° {lat < 0 ? "S" : "N"} ·{" "}
                  {formatNumber(Math.abs(longitude), 2)}°{" "}
                  {longitude < 0 ? "W" : "E"}
                </h1>
                {center && (
                  <>
                    <p>
                      {t("Środek mapy")} · {clock(grid.observation)}
                    </p>
                    <div className="reading">
                      <AnimatedNumber value={center[0]} />
                      <sup>°C</sup>
                    </div>
                    <dl className="metrics">
                      <Metric icon={Wind} name={t("Wiatr")} unit="km/h">
                        <AnimatedNumber
                          value={Math.hypot(center[1], center[2])}
                        />
                      </Metric>
                      <Metric icon={CloudRain} name={t("Opady")} unit="mm/h">
                        <AnimatedNumber value={center[3]} />
                      </Metric>
                    </dl>
                  </>
                )}
                <p>
                  {data.failed
                    ? t("Nie udało się wczytać pomiarów.")
                    : empty
                      ? t("Brak dostępnych pomiarów.")
                      : world
                        ? t(
                            "Przybliż mapę lub wybierz punkt, aby zobaczyć pomiary stacji IoT.",
                          )
                        : t("Brak pomiarów stacji IoT w tym widoku.")}
                </p>
                {data.failed ? (
                  <Button onClick={reload}>{t("Spróbuj ponownie")}</Button>
                ) : (
                  <Button onClick={() => controls.home()}>
                    {t("Pokaż Europę")}
                  </Button>
                )}
              </div>
            )}
            {!!(data.next || data.page) && (
              <div className="flex gap-2 mt-3">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!data.page}
                  onClick={() => data.setPage(data.page - 1)}
                >
                  {t("Wstecz")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!data.next}
                  onClick={() => data.setPage(data.next!)}
                >
                  {t("Dalej")}
                </Button>
              </div>
            )}
            <footer>
              <details>
                <summary>{t("Źródła danych")}</summary>
                <p>
                  {session.simulation && t("Pomiary symulowane.")}{" "}
                  {t("Lokalizacje")} · GeoNames CC BY 4.0. {t("Granice")} ·
                  Natural Earth,
                  <a href="https://docs.overturemaps.org/attribution/">
                    {" "}
                    Overture Maps
                  </a>{" "}
                  {t("i")}
                  <a href="https://www.openstreetmap.org/copyright">
                    {" "}
                    © OpenStreetMap
                  </a>{" "}
                  (ODbL).
                </p>
                <p>
                  {t(
                    "Czas w Warszawie. Smugi wskazują, dokąd wieje wiatr. Zmianę temperatury liczymy od początku przedziału.",
                  )}
                </p>
              </details>
            </footer>
          </div>
        </aside>
        <section className="workspace" aria-label={t("Mapa obserwacji")}>
          <WeatherMap
            simulation={session.simulation}
            controls={controls}
            points={points}
            selected={selected}
            layer={layer}
            setLayer={setLayer}
            tiles={grid.tiles}
            waitingForModel={grid.waiting}
            select={(p) => select(p.path)}
            isLoading={isLoading || grid.loading}
          />
          {warning && (
            <div className="notice" role="status">
              <CircleAlert size={16} />
              {warning}
            </div>
          )}
          <Timeline
            times={times}
            at={at}
            live={data.live}
            seek={seek}
            minutes={minutes}
            setMinutes={setMinutes}
          />
        </section>
      </main>
    </>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(
  <header>
    <Brand />
  </header>,
);
connect()
  .then((session) =>
    root.render(
      <MotionConfig reducedMotion="user">
        <App session={session} />
      </MotionConfig>,
    ),
  )
  .catch(() =>
    root.render(
      <>
        <header>
          <Brand />
        </header>
        <div className="session-error" role="alert">
          {t("Nie udało się otworzyć sesji.")}{" "}
          <a className="underline" href="/">
            {t("Spróbuj ponownie")}
          </a>
        </div>
      </>,
    ),
  );
