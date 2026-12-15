import { t } from "./i18n";
import { ChevronLeft, ChevronRight, Pause, Play, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { clock } from "./weather";
import { useEffect, useState } from "react";

type Props = {
  times: number[];
  at: number;
  live: boolean;
  seek: (v: number | null) => void;
  minutes: number;
  setMinutes: (n: number) => void;
};
export function Timeline({
  times,
  at,
  live,
  seek,
  minutes,
  setMinutes,
}: Props) {
  const [playing, play] = useState(false);
  const index = times.indexOf(at);
  const last = times.length - 1;
  function jump(t: number | null) {
    play(false);
    seek(t);
  }
  const next = times[index + 1];
  useEffect(() => {
    if (!playing) return;
    if (live || next == null) {
      play(false);
      if (!live) seek(null);
      return;
    }
    const timer = setTimeout(() => seek(next), 700);
    return () => clearTimeout(timer);
  }, [playing, live, next, seek]);
  const progress = last > 0 ? (100 * index) / last : 0;
  return (
    <div className="timeline" role="group" aria-label={t("Historia pomiarów")}>
      <div className="transport flex items-center">
        <Button
          size="icon"
          className="mr-1"
          disabled={last < 1}
          aria-label={playing ? t("Zatrzymaj") : t("Odtwórz historię")}
          onClick={() => {
            if (!playing && index === last) seek(times[0]);
            play(!playing);
          }}
        >
          {playing ? (
            <Pause fill="currentColor" />
          ) : (
            <Play fill="currentColor" />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={index <= 0}
          aria-label={t("Poprzedni pomiar")}
          onClick={() => jump(times[index - 1])}
        >
          <ChevronLeft />
        </Button>
        <div className="observation-time">
          <strong>{at ? clock(at) : "—"}</strong>
          <span>
            {!at ? t("Brak danych") : live ? t("Ostatni") : t("Historia")}
          </span>
        </div>
        <Button
          variant="ghost"
          size="icon"
          disabled={index >= last}
          aria-label={t("Następny pomiar")}
          onClick={() => jump(times[index + 1])}
        >
          <ChevronRight />
        </Button>
      </div>
      <div className="track">
        <input
          type="range"
          min={0}
          max={Math.max(0, last)}
          step={1}
          value={Math.max(0, index)}
          aria-label={t("Oś czasu")}
          aria-valuetext={at ? clock(at) : t("Brak pomiarów")}
          disabled={last < 1}
          onChange={(e) => jump(times[Number(e.target.value)])}
          style={{
            background: `linear-gradient(to right,var(--primary) ${progress}%,var(--border-strong) 0) center / 100% 3px no-repeat`,
          }}
        />
        <div className="flex justify-between">
          {Array.from({ length: Math.min(5, times.length) }, (_, i) => (
            <span key={i}>
              {clock(
                times[Math.round((i * last) / Math.max(1, Math.min(4, last)))],
              )}
            </span>
          ))}
        </div>
      </div>
      <div className="interval flex items-center gap-3">
        <select
          aria-label={t("Zakres historii")}
          value={minutes}
          onChange={(e) => {
            setMinutes(Number(e.target.value));
            jump(null);
          }}
        >
          {[15, 30, 60].map((n) => (
            <option key={n} value={n}>
              {n} min
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant={live ? "active" : "outline"}
          onClick={() => jump(null)}
          disabled={!at}
          aria-pressed={live}
        >
          <Radio /> {t("Na żywo")}
        </Button>
      </div>
    </div>
  );
}
