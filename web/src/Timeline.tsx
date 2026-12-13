import { ArrowLeft, ArrowRight, Pause, Play, Radio } from "lucide-react";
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
  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      play(false);
      seek(null);
      return;
    }
    const timer = setTimeout(() => seek(times[index + 1]), 500);
    return () => clearTimeout(timer);
  }, [playing, at, last, seek]);
  return (
    <div className="timeline panel">
      <div className="flex items-center gap-1">
        <Button
          size="icon"
          className="rounded-full"
          disabled={last < 1}
          aria-label={playing ? "Zatrzymaj" : "Odtwórz historię"}
          onClick={() => {
            if (!playing && index === last) seek(times[0]);
            play(!playing);
          }}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={index <= 0}
          aria-label="Poprzedni pomiar"
          onClick={() => jump(times[index - 1])}
        >
          <ArrowLeft />
        </Button>
        <strong className="text-sm">{clock(at)}</strong>
        <Button
          variant="ghost"
          size="icon"
          disabled={index >= last}
          aria-label="Następny pomiar"
          onClick={() => jump(times[index + 1])}
        >
          <ArrowRight />
        </Button>
      </div>
      <div className="track">
        <input
          type="range"
          min={0}
          max={last}
          step={1}
          value={index}
          aria-label="Oś czasu"
          aria-valuetext={clock(at)}
          disabled={last < 1}
          onChange={(e) => jump(times[Number(e.target.value)])}
          style={{
            background: `linear-gradient(to right,#5eead4 ${last ? (100 * index) / last : 100}%,#33465a 0)`,
          }}
        />
        <div className="flex justify-between pt-2 text-[11px] text-slate-400">
          {[
            ...new Set([
              0,
              Math.round(last / 4),
              Math.round(last / 2),
              Math.round(last * 0.75),
              last,
            ]),
          ].map((i) => (
            <span key={i}>{clock(times[i])}</span>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <select
          aria-label="Zakres historii"
          value={minutes}
          onChange={(e) => {
            setMinutes(Number(e.target.value));
            jump(null);
          }}
          className="bg-transparent text-xs text-slate-300"
        >
          {[15, 30, 60].map((n) => (
            <option key={n} value={n}>
              {n} min
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant={live ? "active" : "ghost"}
          onClick={() => jump(null)}
          aria-pressed={live}
        >
          <Radio />
          Na żywo
        </Button>
      </div>
    </div>
  );
}
