/**
 * Where a ride goes, and how far the car drives for it. Safe in the browser.
 *
 * One road for everything: the map, the price in the form and the price on the
 * server all use the Road below, worked out by lib/road-server.ts and served
 * to the browser by GET /api/road.
 */
import { DEFAULT_PRICING, DESTINATIONS, REAL_KM_PER_HOUR, roadDistanceKm, type PricingConfig } from "./pricing";

/** [lat, lon] */
export type Point = [number, number];

export type Road = {
  /** The customer's road: pickup → stops → destination, km. */
  km: number;
  /** Everything the car drives, from Kigali and back to Kigali, km. */
  carKm: number;
  /** Driving time for the customer's road, at the speed cars really do here. */
  minutes: number;
  /** All in and around Kigali: priced as a city ride. */
  city: boolean;
  /** The line for the map. Empty when only the distance is known. */
  line: Point[];
};

export const KIGALI: Point = [-1.9441, 30.0619];
export const KIGALI_AIRPORT: Point = [-1.9686, 30.1395];

/** Straight-line km between two points. */
const straightKm = (a: Point, b: Point) => roadDistanceKm(a, b) / STRAIGHT_TO_ROAD;
const STRAIGHT_TO_ROAD = 1.4; // ROAD_DISTANCE_FACTOR in lib/pricing.ts

export const inRwanda = ([lat, lon]: Point) => lat >= -2.86 && lat <= -1.03 && lon >= 28.84 && lon <= 30.92;
export const isAirport = (p: Point) => straightKm(p, KIGALI_AIRPORT) <= 2.5;
export const inKigali = (p: Point, cfg: PricingConfig = DEFAULT_PRICING) => roadDistanceKm(KIGALI, p) <= cfg.outOfTown.cityKm;

/** At most this many places on one road (pickup, stops, destination). */
export const MAX_ROAD_POINTS = 12;

export const roadKey = (points: readonly Point[]) => points.map(([a, b]) => `${a.toFixed(5)},${b.toFixed(5)}`).join(";");

/** Points from "lat,lon;lat,lon", or null when they aren't at least two places in Rwanda. */
export function parseRoadKey(text: string): Point[] | null {
  const points = text.split(";").map((p) => p.split(",").map((n) => (n.trim() === "" ? NaN : Number(n))));
  if (points.length < 2 || points.length > MAX_ROAD_POINTS) return null;
  if (!points.every((p) => p.length === 2 && p.every(Number.isFinite) && inRwanda(p as Point))) return null;
  return points as Point[];
}

/**
 * The saved distance (DESTINATIONS), for a ride between Kigali and one of the
 * destinations on the Popular routes page: the form then shows that page's price.
 * Not from the airport, which is a good 10 km from where those distances start.
 */
export function savedKm(points: readonly Point[], cfg: PricingConfig = DEFAULT_PRICING): number | null {
  if (points.length !== 2 || points.some(isAirport)) return null;
  const [a, b] = points;
  const far = inKigali(a, cfg) ? b : inKigali(b, cfg) ? a : null;
  if (!far || inKigali(far, cfg)) return null;
  const near = DESTINATIONS.filter((d) => !d.loop)
    .map((d) => ({ km: d.km, away: straightKm(far, d.coords) }))
    .sort((x, y) => x.away - y.away)[0];
  return near.away <= 4 ? near.km : null;
}

/**
 * How the car gets back to where it started, as points to route:
 * destination → Kigali → pickup. An end that is in Kigali counts as Kigali.
 * null: straight back the way it came (no stops, one end in Kigali).
 */
export function wayBack(points: readonly Point[], cfg: PricingConfig = DEFAULT_PRICING): Point[] | null {
  const from = points[0];
  const to = points[points.length - 1];
  const home = inKigali(from, cfg) ? from : inKigali(to, cfg) ? to : null;
  if (home && points.length === 2) return null;
  if (!home) return [to, KIGALI, from];
  return [to, from];
}

/** The Road from measured distances. backKm: the wayBack() distance, or null when it's the same road. */
export function buildRoad(
  points: readonly Point[], km: number, backKm: number | null, drivingMinutes: number, line: Point[], cfg: PricingConfig = DEFAULT_PRICING,
): Road {
  const city = km <= cfg.outOfTown.cityKm && points.every((p) => inKigali(p, cfg));
  return {
    km,
    carKm: km + (backKm ?? km),
    // The map service assumes empty roads; Rwanda's hills are slower.
    minutes: Math.max(drivingMinutes, (km / REAL_KM_PER_HOUR) * 60),
    city,
    line,
  };
}

/** A link that opens the same road in Google Maps, for the team and the customer. */
export function mapLink(points: readonly Point[]): string {
  const at = ([a, b]: Point) => `${a.toFixed(5)},${b.toFixed(5)}`;
  const q = new URLSearchParams({ api: "1", origin: at(points[0]), destination: at(points[points.length - 1]) });
  if (points.length > 2) q.set("waypoints", points.slice(1, -1).map(at).join("|"));
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}
