import { useCallback, useMemo, useEffect, useRef, useState } from "react";
import { cityZoom, overviewZoom, projection, type Camera } from "./camera";
import { levelOf, type Page, type Point } from "./weather";
import type { Session } from "./session";

type Cache = Map<string, Page[]>;
const keyOf = (parent: string, n: number) => parent + "|" + n;
const ms = (p: Page) => Date.parse(p.at);
const hour = 3600000;
const empty: Page[] = [];

// Both live and pinned views share immutable pages. Bound the number of
// visited branches without evicting any part of the current viewport.
function store(cache: Cache, id: string, frames: Page[], wanted: string[]) {
  const next = new Map(cache);
  next.delete(id);
  next.set(id, frames);
  for (const old of next.keys()) {
    if (next.size <= 36) break;
    if (!wanted.includes(old)) next.delete(old);
  }
  return next;
}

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
    camera.zoom < cityZoom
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
  const series = cache.get(key(parent)) ?? empty;
  return {
    points,
    root,
    first,
    at,
    end,
    selected,
    parent,
    series,
    wanted: [...wanted],
    page: Object.hasOwn(pages, parent) ? pages[parent] : 0,
    next: series.find((f) => ms(f) === at)?.next,
  };
}

export function useWeather(
  session: Session,
  camera: Camera,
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
  const latestRoot = cache.get(keyOf("", pages[""] ?? 0))?.at(-1);
  const end = latestRoot ? ms(latestRoot) : 0;
  // Pin references to the observed pages, including the start of the window.
  // Polling continues independently so returning to live needs no extra request.
  const [history, setHistory] = useState<{
    at: number;
    end: number;
    pages: Cache;
  } | null>(null);
  const seek = useCallback(
    (at: number | null) => {
      setHistory((prev) =>
        at == null ? null : { ...(prev ?? { end, pages: cache }), at },
      );
    },
    [cache, end],
  );
  const source = history?.pages ?? cache;
  const view = useMemo(
    () =>
      resolve(source, pages, camera, history?.at ?? null, minutes, selection),
    [source, pages, camera, history?.at, minutes, selection],
  );
  // Scrubbing changes the cursor, not the underlying chart geometry.
  const times = useMemo(
    () => view.root.map(ms).filter((t) => t >= view.first),
    [view.root, view.first],
  );
  const frames = useMemo(
    () => view.series.filter((f) => ms(f) >= view.first && ms(f) <= view.end),
    [view.series, view.first, view.end],
  );
  const keys = view.wanted.join("\n");
  // Camera moves inside the same branches do not invalidate GPU buffers.
  const points = useMemo(
    () => view.points,
    [source, keys, view.at, view.first],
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
  // A revisited branch may lag behind the pinned overview. Fill its missing
  // tail without dropping older samples or advancing the replay window.
  useEffect(() => {
    const wanted = keys.split("\n");
    setHistory((prev) => {
      if (!prev) return prev;
      let pinned = prev.pages;
      for (const id of wanted) {
        const frames = cache.get(id);
        if (!frames?.length) continue;
        const saved = pinned.get(id) ?? empty;
        const last = saved.length ? ms(saved[saved.length - 1]) : 0;
        if (last >= prev.end) continue;
        const missing = frames.filter((p) => ms(p) > last && ms(p) <= prev.end);
        if (missing.length)
          pinned = store(pinned, id, saved.concat(missing), wanted);
      }
      return pinned === prev.pages ? prev : { ...prev, pages: pinned };
    });
  }, [cache, keys]);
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
      if (
        (checked.current.get(id) === revision && latest.current.has(id)) ||
        active.current.has(id)
      )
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
        checked.current.set(id, revision);
        setErrors((prev) => {
          if (!prev.has(id)) return prev;
          const set = new Set(prev);
          set.delete(id);
          return set;
        });
        if (
          !updates.length &&
          latest.current.has(id) &&
          (!previous.length || ms(previous[0]) > Date.now() - hour)
        )
          return;
        const frames = previous
          .concat(updates)
          .filter((p) => ms(p) > Date.now() - hour)
          .slice(-60);
        latest.current = store(latest.current, id, frames, wanted);
        for (const old of checked.current.keys()) {
          if (!latest.current.has(old)) checked.current.delete(old);
        }
        // Publish new branches progressively. Existing branches are refreshed
        // together so a station doesn't briefly revert to a country.
        if (!previous.length) setCache(latest.current);
      } catch {
        if (!controller.signal.aborted)
          setErrors((prev) => new Set(prev).add(id));
      } finally {
        if (active.current.get(id) === controller) {
          active.current.delete(id);
          if (!active.current.size) setCache(latest.current);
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
    times,
    frames,
    live: !history,
    seek,
    end,
    points,
    failed,
    isLoading,
    refreshing: loading.size > 0,
    reload: () => refresh((i) => i + 1),
    setPage: (n: number) => setPages((prev) => ({ ...prev, [view.parent]: n })),
  };
}
