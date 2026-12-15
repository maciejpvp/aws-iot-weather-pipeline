import { t } from "./i18n";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { animate } from "motion/react";
import { clock, number, type Page } from "./weather";
import { timing, useReducedMotion } from "./motion";

type Reading = { time: number; value?: number; x: number; y: number };
type Props = {
  frames: Page[];
  name: string;
  times: number[];
  at: number;
  seek: (time: number) => void;
};
const width = 240;
const height = 88;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function geometry(frames: Page[], name: string, times: number[]) {
  const values = new Map(
    frames.map((frame) => [
      Date.parse(frame.at),
      frame.points.find((p) => p.name === name)?.current.temperature,
    ]),
  );
  const valid = Array.from(values.values()).filter((v) => v != null);
  const low = Math.min(...valid),
    high = Math.max(...valid);
  const middle = valid.length ? Math.round((low + high) * 5) / 10 : 0;
  const span = Math.max(
    0.1,
    Math.ceil(Math.max(high - middle, middle - low) * 10 - 1e-8) / 10,
  );
  const points = times.map((time, i) => {
    const value = values.get(time);
    return {
      time,
      value,
      x: (width * i) / Math.max(1, times.length - 1),
      y: height / 2 - (((value ?? middle) - middle) * 35) / span,
    };
  });
  return {
    points,
    valid: valid.length,
    ticks: [middle + span, middle, middle - span],
  };
}

// Match samples by observation time, never by SVG path segment. Retiring
// samples slide out on the left. Missing observations split both paths.
function transition(before: Reading[], after: Reading[]) {
  const previous = new Map(before.map((p) => [p.time, p]));
  const step = width / Math.max(1, after.length - 1);
  const start = after.find((p) => previous.has(p.time));
  const shift = start ? previous.get(start.time)!.x - start.x : 0;
  const retiring =
    shift > 0 ? before.filter((p) => p.time < after[0].time && p.x >= 0) : [];
  const pairs = [
    ...retiring.map((p) => [p, { ...p, x: p.x - shift }]),
    ...after.map((p) => {
      const from = previous.get(p.time);
      return [
        from?.value != null ? from : { ...p, x: p.x + Math.max(0, shift) },
        p,
      ];
    }),
  ];
  return (t: number) =>
    t === 1
      ? after
      : pairs
          .map(([a, b]) => ({
            ...b,
            x: lerp(a.x, b.x, t),
            y: lerp(a.y, b.y, t),
          }))
          .filter((p) => p.x >= -step);
}

export function History({ frames, name, times, at, seek }: Props) {
  const { points, valid, ticks } = useMemo(
    () => geometry(frames, name, times),
    [frames, name, times],
  );
  const chart = useRef<SVGSVGElement>(null);
  const rendered = useRef<Reading[]>([]);
  const reduced = useReducedMotion();
  const [hover, setHover] = useState<number>();
  const index = times.indexOf(at);
  const cursor = hover != null && hover < times.length ? hover : index;
  const sample = points[cursor];
  const drawCursor = (data: Reading[]) => {
    const point = data.find((p) => p.time === sample?.time);
    const group = chart.current!.querySelector("g")!;
    group.style.visibility = point?.value == null ? "hidden" : "visible";
    if (!point) return;
    group.setAttribute("transform", `translate(${point.x},0)`);
    group.querySelector("circle")!.setAttribute("cy", String(point.y));
  };
  const cursorRef = useRef(drawCursor);
  useLayoutEffect(() => {
    cursorRef.current = drawCursor;
    drawCursor(rendered.current);
  });
  useLayoutEffect(() => {
    const svg = chart.current!;
    const [fill, line] = svg.querySelectorAll("path");
    const interpolate = transition(rendered.current, points);
    function draw(t: number) {
      const data = (rendered.current = interpolate(t));
      let stroke = "",
        area = "",
        start = 0;
      data.forEach((p, i) => {
        if (p.value == null) return;
        const first = data[i - 1]?.value == null;
        if (first) start = p.x;
        const part = (first ? "M" : "L") + p.x + " " + p.y;
        stroke += part;
        area += part;
        if (data[i + 1]?.value == null) {
          area += `L${p.x} ${height}H${start}Z`;
          if (first) stroke += "h0.1";
        }
      });
      line.setAttribute("d", stroke);
      fill.setAttribute("d", area);
      cursorRef.current(data);
    }
    if (reduced || !rendered.current.length || !valid) return draw(1);
    const animation = animate(0, 1, {
      duration: timing.chart,
      ease: timing.standard,
      onUpdate: draw,
    });
    return () => animation.stop();
  }, [points, reduced, valid]);
  function pick(e: React.MouseEvent) {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(
        times.length - 1,
        Math.round(((e.clientX - box.left) / box.width) * (times.length - 1)),
      ),
    );
  }
  const description = sample
    ? clock(sample.time) +
      " · " +
      (sample.value == null ? t("Brak pomiaru") : number(sample.value) + " °C")
    : t("Brak pomiarów");
  return (
    <section className="history" aria-label={t("Historia temperatury")}>
      <div className="flex items-center justify-between">
        <h2>{t("Historia temperatury")}</h2>
        <span>{description}</span>
      </div>
      <div className="plot">
        <div className="ticks">
          {ticks.map((v, i) => (
            <span key={i}>{valid ? number(v) + "°" : "—"}</span>
          ))}
        </div>
        <div
          className="series"
          role="slider"
          aria-label={t("Temperatura w czasie")}
          tabIndex={valid ? 0 : -1}
          aria-valuetext={description}
          aria-valuenow={Math.max(index, 0)}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, times.length - 1)}
          onMouseMove={(e) => setHover(pick(e))}
          onMouseLeave={() => setHover(undefined)}
          onClick={(e) => {
            if (valid) seek(times[pick(e)]);
          }}
          onKeyDown={(e) => {
            const to = {
              ArrowLeft: index - 1,
              ArrowDown: index - 1,
              ArrowRight: index + 1,
              ArrowUp: index + 1,
              Home: 0,
              End: times.length - 1,
            }[e.key];
            if (to != null) {
              e.preventDefault();
              setHover(undefined);
              if (times[to]) seek(times[to]);
            }
          }}
        >
          <svg
            ref={chart}
            viewBox="0 0 240 88"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {[9, 44, 79].map((y) => (
              <line
                key={y}
                x2="240"
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray="3 3"
              />
            ))}
            <path fill="var(--chart-fill)" fillOpacity=".75" />
            <path
              fill="none"
              stroke="var(--chart-primary)"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <g>
              <line
                y2="88"
                stroke="var(--chart-primary)"
                strokeDasharray="3 3"
              />
              <circle
                r="4"
                fill="var(--primary)"
                stroke="var(--surface)"
                strokeWidth="1.5"
              />
            </g>
          </svg>
          <div className="flex justify-between">
            {times.length > 0 && <span>{clock(times[0])}</span>}
            {times.length > 2 && (
              <span>{clock(times[Math.floor(times.length / 2)])}</span>
            )}
            {times.length > 1 && <span>{clock(times[times.length - 1])}</span>}
          </div>
        </div>
      </div>
    </section>
  );
}
