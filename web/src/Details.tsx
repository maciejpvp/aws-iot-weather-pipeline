import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  ChevronsUpDown,
  CloudRain,
  Droplets,
  Gauge,
  Navigation,
  RadioTower,
  Wind,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  alignment,
  change,
  clock,
  label,
  number,
  signed,
  type Page,
  type Point,
} from "./weather";

type Props = {
  points: Point[];
  selected: Point;
  depth: number;
  select: (name: string) => void;
  enter: (name: string) => void;
  frames: Page[];
  at: number;
  seek: (t: number) => void;
};
export function Details({
  points,
  selected,
  depth,
  select,
  enter,
  frames,
  at,
  seek,
}: Props) {
  const s = selected.current,
    delta = change(selected);
  const pair = depth === 0 ? alignment(points, selected) : undefined;
  const bearing = s
    ? ((Math.atan2(s.east, s.north) * 180) / Math.PI + 360) % 360
    : 0;
  const direction = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][
    Math.round(bearing / 45) % 8
  ];
  const coherent = s && Math.hypot(s.north, s.east) > 0.5;
  return (
    <aside>
      <div className="eyebrow">
        {
          ["Kraj / terytorium", "Miasto", "Dzielnica", "Ulica", "Stacja"][
            depth + 1
          ]
        }
      </div>
      <div className="relative my-2 flex items-center justify-between gap-2">
        <h1 className="truncate text-[27px] font-semibold tracking-tight">
          {label(selected.name)}
        </h1>
        <ChevronsUpDown className="size-5 text-slate-400" />
        <select
          className="absolute inset-0 w-full cursor-pointer opacity-0"
          aria-label="Wybierz lokalizację"
          value={selected.name}
          onChange={(e) => select(e.target.value)}
        >
          {points.map((p) => (
            <option key={p.name} value={p.name}>
              {label(p.name)}
            </option>
          ))}
        </select>
      </div>
      {s ? (
        <>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <RadioTower size={15} /> Stacje · {s.count} <span>·</span> Pomiar o{" "}
            {clock(s.latest)}
          </div>
          <div className="mt-6 flex items-center justify-between">
            <div className="reading">
              {number(s.temperature)}
              <sup>°C</sup>
            </div>
            {delta !== null && (
              <div
                className={
                  delta > 0 ? "trend warm" : delta < 0 ? "trend cool" : "trend"
                }
              >
                {delta > 0 ? (
                  <ArrowUpRight />
                ) : delta < 0 ? (
                  <ArrowDownRight />
                ) : (
                  <ArrowRight />
                )}
                {signed(delta)}°
              </div>
            )}
          </div>
          <div className="mt-1 text-[13px] text-slate-400">
            Min. {number(s.min)}° <span className="mx-1.5">·</span> Maks.{" "}
            {number(s.max)}°
          </div>
        </>
      ) : (
        <p className="my-6 text-slate-400">Brak pomiaru w tym oknie.</p>
      )}
      <History frames={frames} selected={selected} at={at} seek={seek} />
      {s && (
        <div className="metrics">
          <div>
            <Wind />
            Wiatr <b>{number(s.windSpeed)} km/h</b>
          </div>
          <div>
            <Navigation />
            Kierunek{" "}
            <b className="flex items-center gap-2">
              {coherent ? (
                <>
                  <Navigation
                    fill="currentColor"
                    style={{ transform: `rotate(${bearing - 45}deg)` }}
                  />
                  {direction} · {Math.round(bearing) % 360}°
                </>
              ) : (
                "Zmienny / cisza"
              )}
            </b>
          </div>
          <div>
            <Droplets />
            Wilgotność <b>{Math.round(s.humidity)}%</b>
          </div>
          <div>
            <CloudRain /> Opady{" "}
            <b>{s.rain == null ? "Brak pomiaru" : number(s.rain) + " mm/h"}</b>
          </div>
          <div>
            <Gauge />
            Ciśnienie <b>{Math.round(s.pressure)} hPa</b>
          </div>
        </div>
      )}
      {pair && (
        <div className="mt-4 rounded-lg border border-teal-300/20 bg-teal-300/5 p-3 text-xs leading-relaxed">
          <strong className="text-teal-200">
            {label(pair.from.name)} → {label(pair.to.name)}
          </strong>
          <p>
            Wiatr w kierunku drugiego miasta ·{" "}
            {number(pair.from.current!.windSpeed)} km/h. Wzrost temperatury u
            celu · {number(change(pair.to)!)}°C.
          </p>
        </div>
      )}
      {depth < 3 ? (
        <Button className="mt-5 w-full" onClick={() => enter(selected.name)}>
          {
            ["Pokaż miasta", "Pokaż dzielnice", "Pokaż ulice", "Pokaż stacje"][
              depth + 1
            ]
          }
          <ArrowRight />
        </Button>
      ) : (
        s && (
          <p className="mt-5 text-sm text-teal-200">
            {Math.abs(s.lat).toFixed(5)}° {s.lat < 0 ? "S" : "N"} ·{" "}
            {Math.abs(s.lon).toFixed(5)}° {s.lon < 0 ? "W" : "E"}
          </p>
        )
      )}
      <p className="mt-4 text-xs leading-relaxed text-slate-400">
        Smugi wskazują, dokąd wieje wiatr. Kolory między punktami są
        interpolowane. Zmiana temperatury nie przesądza o jej przyczynie.
      </p>
    </aside>
  );
}

function History({
  frames,
  selected,
  at,
  seek,
}: {
  frames: Page[];
  selected: Point;
  at: number;
  seek: (t: number) => void;
}) {
  const samples = frames.map(
    (f) => f.points.find((p) => p.name === selected.name)?.current.temperature,
  );
  const valid = samples.filter((t) => t !== undefined);
  const lo = Math.min(...valid),
    hi = Math.max(...valid);
  const x = (i: number) => 4 + (240 * i) / Math.max(1, samples.length - 1);
  const y = (t: number) => (hi === lo ? 30 : 52 - (44 * (t - lo)) / (hi - lo));
  const index = frames.findIndex((f) => Date.parse(f.at) === at);
  const d = samples
    .map((t, i) =>
      t === undefined
        ? ""
        : `${samples[i - 1] === undefined ? "M" : "L"}${x(i)} ${y(t)}`,
    )
    .join(" ");
  if (!frames.length) return null;
  return (
    <div className="comparison">
      <div className="flex items-center justify-between">
        <span>Temperatura</span>
        <span className="text-teal-200">
          {clock(at)} · {number(selected.current.temperature)}°C
        </span>
      </div>
      <svg
        className="mt-2 block h-16 w-full cursor-crosshair"
        viewBox="0 0 248 60"
        preserveAspectRatio="none"
        aria-label="Historia temperatury"
        role="img"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const i = Math.round(
            ((e.clientX - box.left) / box.width) * (frames.length - 1),
          );
          seek(Date.parse(frames[i].at));
        }}
      >
        <path
          d="M0 10 H248 M0 30 H248 M0 50 H248"
          stroke="#304050"
          strokeDasharray="2 4"
        />
        <path
          d={d}
          fill="none"
          stroke="#5eead4"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {index >= 0 && (
          <>
            <line
              x1={x(index)}
              x2={x(index)}
              y1="0"
              y2="60"
              stroke="#fff9"
              strokeDasharray="3 3"
            />
            <circle
              cx={x(index)}
              cy={y(selected.current.temperature)}
              r="3"
              fill="#5eead4"
              stroke="white"
            />
          </>
        )}
      </svg>
      <div className="mt-1 flex justify-between text-[11px]">
        <span>{clock(frames[0].at)}</span>
        <span>
          {number(lo)}° – {number(hi)}°
        </span>
        <span>{clock(frames[frames.length - 1].at)}</span>
      </div>
      <p className="mt-2">
        Zmiana od {clock(frames[0].at)} ·{" "}
        {change(selected) === null
          ? "brak porównania"
          : signed(change(selected)!) + "°C"}
      </p>
    </div>
  );
}
