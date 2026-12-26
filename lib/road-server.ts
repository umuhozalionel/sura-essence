/**
 * Measures roads for GET /api/road and for the price check when a booking is
 * sent. SERVER ONLY. Distances come from the free public OSRM service and are
 * kept for a month, so the form and the booking a minute later get one answer.
 */
import { unstable_cache } from "next/cache";
import type { PricingConfig } from "./pricing";
import { buildRoad, inRwanda, roadKey, savedKm, wayBack, type Point, type Road } from "./road";

type Measured = { km: number; minutes: number; line: Point[] };

const TIMEOUT_MS = 5000;

// Throws when the service doesn't answer: a failure is never cached.
const measure = unstable_cache(
  async (key: string): Promise<Measured> => {
    const path = key.split(";").map((p) => p.split(",").reverse().join(",")).join(";");
    const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${path}?overview=simplified&geometries=geojson`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`OSRM ${res.status}`);
    const data = (await res.json()) as {
      routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
      waypoints?: { distance: number }[];
    };
    const route = data.routes?.[0];
    if (!route || !Number.isFinite(route.distance)) throw new Error("OSRM: no road");
    return {
      km: route.distance / 1000,
      minutes: route.duration / 60,
      line: route.geometry.coordinates.map(([lon, lat]) => [lat, lon] as Point),
    };
  },
  ["road:v1"],
  { revalidate: 30 * 24 * 3600 },
);

/** The road through these places, or null when it can't be measured (the team then confirms the price). */
export async function getRoad(points: readonly Point[], cfg: PricingConfig): Promise<Road | null> {
  if (points.length < 2 || !points.every(inRwanda)) return null;
  const known = savedKm(points, cfg);
  const back = wayBack(points, cfg);
  const [out, home] = await Promise.allSettled([measure(roadKey(points)), back ? measure(roadKey(back)) : Promise.resolve(null)]);
  if (known !== null) {
    const m = out.status === "fulfilled" ? out.value : null;
    return buildRoad(points, known, null, m?.minutes ?? 0, m?.line ?? [], cfg);
  }
  if (out.status === "rejected" || home.status === "rejected") {
    console.warn("[road] not measured:", out.status === "rejected" ? out.reason : (home as PromiseRejectedResult).reason);
    return null;
  }
  return buildRoad(points, out.value.km, home.value?.km ?? null, out.value.minutes, out.value.line, cfg);
}
