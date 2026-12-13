import { useMemo, useEffect, useRef, useState } from "react";
import { overviewZoom, projection, type Camera } from "./camera";
import { levelOf, type Page, type Point } from "./weather";
import type { Session } from "./session";

type Cache = Map<string, Page[]>;
const keyOf = (parent: string, n: number) => parent + "|" + n;
const ms = (p: Page) => Date.parse(p.at);
const hour = 3600000;
const empty: Page[] = [];

// Resolve the visible branches from the same observation time. A coarse
// marker stays visible until its more detailed observations arrive.
function resolve(
  cache: Cache,
  pages: Record<string, number>,
  camera: Camera,
  time: number | null,
  minutes: number,
  selection: string,
) {
  const key = (parent: string) =>
    keyOf(parent, Object.hasOwn(pages, parent) ? pages[parent] : 0);
  const root = cache.get(key("")) ?? empty;
  const end = root.length ? ms(root[root.length - 1]) : 0;
  const times = root.map(ms).filter((t) => t > end - minutes * 60000);
  const first = times[0];
  const at =
    time === null ? end : (times.findLast((t) => t <= time) ?? first ?? 0);
  const { project } = projection(camera);
  const wanted = new Set<string>();
  const points: Point[] = [];

  const depth =
    camera.zoom < 4.65
      ? -1
      : camera.zoom < 8.7
        ? 0
        : camera.zoom < 12.35
          ? 1
          : camera.zoom < 14.8
            ? 2
            : 3;
  function distance(p: Point) {
    const [x, y] = project(p.current.lon, p.current.lat);
    return Math.hypot(x - camera.width / 2, y - camera.height / 2);
  }
  function intersects(p: Point) {
    const [w, s, e, n] = p.current.bounds;
    const [left, bottom] = project(w, s);
    const [right, top] = project(e, n);
    return (
      left < camera.width + 45 &&
      right > -45 &&
      top < camera.height + 45 &&
      bottom > -45
    );
  }
  function visit(parent: string) {
    const id = key(parent);
    wanted.add(id);
    const series = cache.get(id);
    if (!series) return false;
    const snapshot = series.find((p) => ms(p) === at);
    if (!snapshot?.points.length) return false;
    const baseline = series.find((p) => ms(p) === first);
    const start = new Map(baseline?.points.map((p) => [p.name, p.current]));
    const children = snapshot.points.map((p) => ({
      ...p,
      parent,
      path: parent ? parent + "/" + p.name : p.name,
      previous: start.get(p.name) ?? null,
    }));
    for (const p of children) {
      if (levelOf(p.path) < depth && intersects(p) && visit(p.path)) continue;
      points.push(p);
    }
    return true;
  }
  visit("");
  const candidates = points.filter(intersects);
  const selected =
    candidates.find((p) => p.path === selection) ??
    (camera.zoom < overviewZoom
      ? undefined
      : [...candidates].sort((a, b) => distance(a) - distance(b))[0]);
  const parent = selected?.parent ?? "";
  const frames = (cache.get(key(parent)) ?? empty).filter(
    (f) => ms(f) >= first && ms(f) <= end,
  );
  return {
    points,
    times,
    total: root
      .find((f) => ms(f) === at)
      ?.points.reduce((sum, p) => sum + p.current.count, 0),
    at,
    end,
    selected,
    parent,
    frames,
    wanted: [...wanted],
    page: Object.hasOwn(pages, parent) ? pages[parent] : 0,
    next: frames.find((f) => ms(f) === at)?.next,
  };
}

export function useWeather(
  session: Session,
  camera: Camera,
  time: number | null,
  minutes: number,
  selection: string,
) {
  const [cache, setCache] = useState<Cache>(new Map());
  const latest = useRef(cache);
  const [pages, setPages] = useState<Record<string, number>>({});
  const [revision, refresh] = useState(0);
  const [errors, setErrors] = useState(new Set<string>());
  const [loading, setLoading] = useState(new Set<string>());
  const active = useRef(new Map<string, AbortController>());
  const view = resolve(cache, pages, camera, time, minutes, selection);
  const keys = view.wanted.join("\n");
  // Camera moves inside the same branches do not invalidate GPU buffers.
  const points = useMemo(
    () => view.points,
    [cache, keys, view.at, view.times[0]],
  );
  const checked = useRef(new Map<string, number>());
  useEffect(() => {
    const timer = setInterval(() => refresh((i) => i + 1), 30000);
    const requests = active.current;
    return () => {
      clearInterval(timer);
      for (const controller of requests.values()) controller.abort();
    };
  }, []);
  useEffect(() => {
    const wanted = keys.split("\n");
    for (const [id, controller] of active.current) {
      if (!wanted.includes(id)) {
        controller.abort();
        active.current.delete(id);
      }
    }
    setLoading(new Set(active.current.keys()));
    async function load(id: string) {
      if (checked.current.get(id) === revision || active.current.has(id))
        return;
      const controller = new AbortController();
      active.current.set(id, controller);
      setLoading(new Set(active.current.keys()));
      const [parent, page] = id.split("|");
      const params = new URLSearchParams({ parent, page, history: "1" });
      const previous = latest.current.get(id) ?? empty;
      if (previous.length)
        params.set("after", String(ms(previous[previous.length - 1])));
      try {
        const response = await fetch("/api/map?" + params, {
          signal: controller.signal,
          headers: await session.headers(),
        });
        if (!response.ok) throw new Error();
        const updates: Page[] = await response.json();
        if (!Array.isArray(updates)) throw new Error();
        if (controller.signal.aborted) return;
        const frames = previous
          .concat(updates)
          .filter((p) => ms(p) > Date.now() - hour)
          .slice(-60);
        const next = new Map(latest.current);
        next.delete(id);
        next.set(id, frames);
        // Keep a small set of recently visited branches for reverse zoom.
        for (const old of next.keys()) {
          if (next.size <= 36) break;
          if (!wanted.includes(old) && !active.current.has(old)) {
            next.delete(old);
            checked.current.delete(old);
          }
        }
        latest.current = next;
        checked.current.set(id, revision);
        setCache(next);
        setErrors((prev) => {
          const set = new Set(prev);
          set.delete(id);
          return set;
        });
      } catch {
        if (!controller.signal.aborted)
          setErrors((prev) => new Set(prev).add(id));
      } finally {
        if (active.current.get(id) === controller) {
          active.current.delete(id);
          setLoading(new Set(active.current.keys()));
        }
      }
    }
    // Coalesce transient branches during a zoom, without delaying camera motion.
    const timer = setTimeout(
      () => {
        for (const id of wanted) void load(id);
      },
      wanted.length === 1 ? 0 : 65,
    );
    return () => clearTimeout(timer);
  }, [keys, revision, session]);
  const failed = view.wanted.some((id) => errors.has(id));
  const isLoading =
    !failed && (!camera.width || view.wanted.some((id) => !cache.has(id)));
  return {
    ...view,
    points,
    failed,
    isLoading,
    refreshing: loading.size > 0,
    reload: () => refresh((i) => i + 1),
    setPage: (n: number) => setPages((prev) => ({ ...prev, [view.parent]: n })),
  };
}
