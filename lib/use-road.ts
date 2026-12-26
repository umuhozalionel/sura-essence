"use client";

import { useEffect, useState } from "react";
import { roadKey, type Point, type Road } from "./road";

/** none: not enough places yet. failed: the road can't be measured right now (the team confirms the price). */
export type RoadState = { road: Road | null; status: "none" | "loading" | "ready" | "failed" };

/** Longer than the server's own wait for the map service. */
const TIMEOUT_MS = 12_000;

/** The road from GET /api/road; null when it can't be measured. */
export async function fetchRoad(points: readonly Point[], signal?: AbortSignal): Promise<Road | null> {
  try {
    const limit = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(`/api/road?${new URLSearchParams({ points: roadKey(points) })}`, {
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
    return res.ok ? ((await res.json()) as Road) : null;
  } catch {
    return null;
  }
}

/** The road through `points`, measured again whenever they change. */
export function useRoad(points: readonly Point[] | null): RoadState {
  const key = points ? roadKey(points) : null;
  const [done, setDone] = useState<{ key: string; road: Road | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const at = key.split(";").map((p) => p.split(",").map(Number) as Point);
    void fetchRoad(at, controller.signal).then((road) => {
      if (!controller.signal.aborted) setDone({ key, road });
    });
    return () => controller.abort();
  }, [key]);

  if (!key) return { road: null, status: "none" };
  if (done?.key !== key) return { road: null, status: "loading" };
  return { road: done.road, status: done.road ? "ready" : "failed" };
}
