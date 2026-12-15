import { t } from "./i18n";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { animate } from "motion/react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Clock3,
  CloudRain,
  Droplets,
  Gauge,
  Navigation,
  RadioTower,
  Wind,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  formatNumber,
  alignment,
  change,
  clock,
  label,
  levelOf,
  type Page,
  type Point,
} from "./weather";
import { AnimatedNumber, timing, useReducedMotion } from "./motion";
import { History } from "./History";

type Props = {
  points: Point[];
  selected: Point;
  select: (p: Point) => void;
  enter: () => void;
  frames: Page[];
  times: number[];
  at: number;
  seek: (t: number) => void;
};

export function Metric({
  icon: Icon,
  name,
  children,
  unit,
}: {
  icon: LucideIcon;
  name: string;
  children: ReactNode;
  unit?: string;
}) {
  return (
    <div>
      <dt>
        <Icon aria-hidden="true" />
        {name}
      </dt>
      <dd>
        {children}
        {unit && <span className="unit">{unit}</span>}
      </dd>
    </div>
  );
}

export function Details({
  points,
  selected,
  select,
  enter,
  frames,
  times,
  at,
  seek,
}: Props) {
  const s = selected.current;
  const depth = levelOf(selected.path);
  const delta = change(selected);
  const pair = depth === 0 ? alignment(points, selected) : undefined;
  const bearing = ((Math.atan2(s.east, s.north) * 180) / Math.PI + 360) % 360;
  const direction = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][
    Math.round(bearing / 45) % 8
  ];
  const coherent = Math.hypot(s.north, s.east) > 0.5;
  const heading = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    if (reduced) {
      heading.current!.style.opacity = "1";
      return;
    }
    const transition = animate(
      heading.current!,
      { opacity: [0.6, 1] },
      { duration: timing.content, ease: timing.standard },
    );
    return () => transition.stop();
  }, [selected.path, reduced]);
  const Trend =
    delta && delta > 0
      ? ArrowUpRight
      : delta && delta < 0
        ? ArrowDownRight
        : ArrowRight;
  const stale = at - Date.parse(s.latest) > 180000;
  return (
    <>
      <div className="entity">
        <div ref={heading}>
          <div className="context">
            {
              [
                t("Kraj / terytorium"),
                t("Miasto"),
                t("Dzielnica"),
                t("Ulica"),
                t("Stacja"),
              ][depth + 1]
            }
          </div>
          <div className="location">
            <h1 title={label(selected.name)}>
              <span>{label(selected.name)}</span>
            </h1>
            <ChevronDown size={18} aria-hidden="true" />
            <select
              aria-label={t("Wybierz lokalizację")}
              value={selected.name}
              onChange={(e) => {
                const p = points.find((p) => p.name === e.target.value);
                if (p) select(p);
              }}
            >
              {points.map((p) => (
                <option key={p.path} value={p.name}>
                  {label(p.name)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="metadata">
          <span>
            <RadioTower />
            {t("Stacje")} <AnimatedNumber value={s.count} precision={0} />
          </span>
          <span className={stale ? "stale" : ""}>
            <Clock3 />
            {stale ? t("Stary pomiar") : t("Pomiar")} {clock(s.latest)}
          </span>
        </div>
      </div>
      <section className="temperature">
        <h2>{depth === 3 ? t("Temperatura") : t("Średnia temperatura")}</h2>
        <div className="summary">
          <div className="reading">
            <AnimatedNumber value={s.temperature} />
            <sup>°C</sup>
          </div>
          <div className="trend">
            {delta != null ? (
              <>
                <div>
                  <Trend size={17} />
                  <AnimatedNumber signed value={delta} /> °C
                </div>
                <span>
                  {t("od")} {clock(times[0])}
                </span>
              </>
            ) : (
              t("Brak porównania")
            )}
          </div>
        </div>
        <div className="extremes">
          <span>
            Min.{" "}
            <b>
              <AnimatedNumber value={s.min} /> °C
            </b>
          </span>
          <span>
            {t("Maks.")}{" "}
            <b>
              <AnimatedNumber value={s.max} /> °C
            </b>
          </span>
        </div>
      </section>
      <History
        frames={frames}
        name={selected.name}
        times={times}
        at={at}
        seek={seek}
      />
      <dl className="metrics">
        <Metric icon={Wind} name={t("Wiatr")} unit="km/h">
          <AnimatedNumber value={s.windSpeed} />
        </Metric>
        <Metric icon={Navigation} name={t("Kierunek")}>
          {coherent ? (
            <>
              <ArrowUp
                aria-hidden="true"
                size={16}
                style={{ transform: `rotate(${bearing}deg)` }}
              />
              {direction}
              <span className="bearing">{Math.round(bearing) % 360}°</span>
            </>
          ) : (
            <span className="missing">{t("Zmienny / cisza")}</span>
          )}
        </Metric>
        <Metric icon={Droplets} name={t("Wilgotność")} unit="%">
          <AnimatedNumber value={s.humidity} precision={0} />
        </Metric>
        <Metric
          icon={CloudRain}
          name={t("Opady")}
          unit={s.rain != null ? "mm/h" : undefined}
        >
          {s.rain == null ? (
            <span className="missing">{t("Brak pomiaru")}</span>
          ) : (
            <AnimatedNumber value={s.rain} />
          )}
        </Metric>
        <Metric icon={Gauge} name={t("Ciśnienie")} unit="hPa">
          <AnimatedNumber value={s.pressure} precision={0} />
        </Metric>
      </dl>
      {depth < 3 ? (
        <Button className="drill w-full" onClick={enter}>
          {
            [
              t("Pokaż miasta"),
              t("Pokaż dzielnice"),
              t("Pokaż ulice"),
              t("Pokaż stacje"),
            ][depth + 1]
          }
          <ArrowRight />
        </Button>
      ) : (
        <div className="coordinates">
          {formatNumber(Math.abs(s.lat), 5)}° {s.lat < 0 ? "S" : "N"} ·{" "}
          {formatNumber(Math.abs(s.lon), 5)}° {s.lon < 0 ? "W" : "E"}
        </div>
      )}
      {pair && (
        <details className="alignment">
          <summary>
            {label(pair.from.name)} → {label(pair.to.name)}
          </summary>
          <p>
            {t("Wiatr w stronę drugiego miasta")} ·{" "}
            <AnimatedNumber value={pair.from.current.windSpeed} /> km/h.
            {t("Temperatura u celu wzrosła o")}{" "}
            <AnimatedNumber value={change(pair.to)} /> °C.{" "}
            {t("Zbieżność nie przesądza o przyczynie zmiany.")}
          </p>
        </details>
      )}
    </>
  );
}
