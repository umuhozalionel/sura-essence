/**
 * Finding a place in Rwanda for the booking forms: names from OpenStreetMap
 * (the free Photon service) and Google plus codes. Browser side.
 *
 * Every result says which district it is in, because many places share a name:
 * there is a Mushubati in Muhanga and another in Rutsiro, 60 km apart.
 */
import { roadDistanceKm } from "./pricing";
import { KIGALI, KIGALI_AIRPORT, inRwanda, type Point } from "./road";

/** What a place is, for the small label beside its name. "other" shows none. */
export type PlaceKind = "town" | "hotel" | "health" | "school" | "worship" | "food" | "airport" | "transport" | "road" | "shop" | "park" | "other";

export type FoundPlace = {
  name: string;
  /** "Rutsiro" (without the word District), or null when the map doesn't say. */
  district: string | null;
  /** The nearest district town, used when there is no district. */
  near: string;
  kind: PlaceKind;
  coords: Point;
};

type PhotonFeature = {
  properties: {
    name?: string; street?: string; city?: string; county?: string; district?: string; countrycode?: string;
    osm_key?: string; osm_value?: string; type?: string;
  };
  geometry: { coordinates: [number, number] }; // [lon, lat]
};

const PHOTON = "https://photon.komoot.io";
const TIMEOUT_MS = 8000;
const SHOWN = 6;

/** Rough positions of the district towns: only ever used to say "near …". */
const TOWNS: [string, number, number][] = [
  ["Kigali", -1.944, 30.062], ["Nyamata", -2.146, 30.09], ["Rwamagana", -1.949, 30.435], ["Kayonza", -1.9, 30.508],
  ["Kibungo", -2.16, 30.543], ["Nyagatare", -1.298, 30.325], ["Kiramuruzi", -1.72, 30.38], ["Kirehe", -2.27, 30.66],
  ["Byumba", -1.576, 30.067], ["Rulindo", -1.73, 29.99], ["Gakenke", -1.69, 29.78], ["Musanze", -1.504, 29.636],
  ["Burera", -1.47, 29.83], ["Gisenyi", -1.694, 29.26], ["Mukamira", -1.63, 29.5], ["Ngororero", -1.87, 29.62],
  ["Rutsiro", -1.93, 29.32], ["Karongi", -2.07, 29.352], ["Nyamasheke", -2.33, 29.13], ["Kamembe", -2.487, 28.909],
  ["Kamonyi", -2.0, 29.9], ["Muhanga", -2.085, 29.756], ["Ruhango", -2.23, 29.78], ["Nyanza", -2.352, 29.75],
  ["Huye", -2.605, 29.74], ["Gisagara", -2.62, 29.84], ["Nyamagabe", -2.47, 29.57], ["Nyaruguru", -2.72, 29.53],
];

function nearestTown([lat, lon]: Point): string {
  let best = TOWNS[0];
  for (const t of TOWNS) if (Math.hypot(t[1] - lat, t[2] - lon) < Math.hypot(best[1] - lat, best[2] - lon)) best = t;
  return best[0];
}

/** Hills, streams and forests share names with towns, and nobody is dropped off at one. */
const NOT_A_STOP: Record<string, readonly string[] | true> = {
  natural: ["peak", "hill", "ridge", "saddle", "valley", "cliff", "wood", "wetland", "scrub", "grassland", "spring", "stream"],
  waterway: true,
  landuse: ["forest", "farmland", "meadow", "quarry"],
};
const isStop = (key = "", value = "") => {
  const rule = NOT_A_STOP[key];
  return !(rule === true || rule?.includes(value));
};

function kindOf(key = "", value = ""): PlaceKind {
  if (key === "place" || key === "boundary") return "town";
  if (key === "aeroway") return "airport";
  if (key === "tourism" && /hotel|guest_house|hostel|motel|apartment|chalet|camp_site/.test(value)) return "hotel";
  if (key === "amenity" || key === "healthcare" || key === "building") {
    if (/hospital|clinic|doctors|pharmacy|dentist|health|centre/.test(value) || key === "healthcare") return "health";
    if (/school|university|college|kindergarten/.test(value)) return "school";
    if (/place_of_worship|church|mosque|cathedral|chapel/.test(value)) return "worship";
    if (/restaurant|cafe|bar|pub|fast_food/.test(value)) return "food";
    if (/bus_station/.test(value)) return "transport";
    if (/hotel/.test(value)) return "hotel";
  }
  if (key === "highway" && value === "bus_stop") return "transport";
  if (key === "highway") return "road";
  if (key === "shop" || value === "marketplace") return "shop";
  if (key === "leisure" && /park|nature_reserve/.test(value)) return "park";
  return "other";
}

const stripDistrict = (s: string) => s.replace(/^district (of|de) /i, "").replace(/\s*district$/i, "").trim();

function fromFeature(f: PhotonFeature): FoundPlace | null {
  const p = f.properties;
  const name = p.name ?? p.street;
  const [lon, lat] = f.geometry.coordinates;
  const coords: Point = [lat, lon];
  if (!name || (p.countrycode && p.countrycode !== "RW") || !inRwanda(coords) || !isStop(p.osm_key, p.osm_value)) return null;
  // In Kigali the district comes as "district", elsewhere as "county".
  const district = [p.county, p.district].find((d) => d && /district/i.test(d)) ?? p.county ?? null;
  return { name, district: district ? stripDistrict(district) : null, near: nearestTown(coords), kind: kindOf(p.osm_key, p.osm_value), coords };
}

async function photon(path: string, params: Record<string, string>, signal: AbortSignal): Promise<PhotonFeature[]> {
  const res = await fetch(`${PHOTON}/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { features?: PhotonFeature[] }).features ?? [];
}

/* ─── plus codes ─────────────────────────────────────────────────────── */

const DIGITS = "23456789CFGHJMPQRVWX";
const PLUS_CODE = /(?:^|\s)([23456789CFGHJMPQRVWX]{4}(?:[23456789CFGHJMPQRVWX]{4})?\+[23456789CFGHJMPQRVWX]{2,3})(?=$|[\s,])/i;

/**
 * The places in Rwanda a Google plus code can mean. A full code (6G7VX9PX+VX7)
 * is one place; the short form people copy (X9PX+VX7) repeats every degree, so
 * it can match a few and the customer picks by district.
 */
export function plusCodePoints(text: string): Point[] {
  const code = PLUS_CODE.exec(text.toUpperCase())?.[1];
  if (!code) return [];
  const all = code.replace("+", "");
  const full = all.length >= 10;
  const digits = full ? all.slice(4) : all;
  const at = (i: number) => DIGITS.indexOf(digits[i]);
  // Pairs of 0.05° and 0.0025°, then 0.000125°; aim for the middle of the square.
  const lat = at(0) * 0.05 + at(2) * 0.0025 + at(4) * 0.000125 + 0.0000625;
  const lon = at(1) * 0.05 + at(3) * 0.0025 + at(5) * 0.000125 + 0.0000625;
  if (full) {
    const p = (i: number) => DIGITS.indexOf(all[i]);
    const point: Point = [p(0) * 20 + p(2) - 90 + lat, p(1) * 20 + p(3) - 180 + lon];
    return inRwanda(point) ? [point] : [];
  }
  const points: Point[] = [];
  for (const la of [-3, -2]) for (const lo of [28, 29, 30]) points.push([la + lat, lo + lon]);
  return points.filter(inRwanda);
}

async function searchPlusCode(query: string, signal: AbortSignal): Promise<FoundPlace[]> {
  const code = PLUS_CODE.exec(query.toUpperCase())![1];
  const found = await Promise.all(
    plusCodePoints(query).map(async (coords): Promise<FoundPlace | null> => {
      const [f] = await photon("reverse", { lat: String(coords[0]), lon: String(coords[1]) }, signal);
      if (f?.properties.countrycode && f.properties.countrycode !== "RW") return null; // across the border
      const around = f ? fromFeature({ ...f, geometry: { coordinates: [coords[1], coords[0]] } }) : null;
      return { name: code, district: around?.district ?? null, near: nearestTown(coords), kind: "other", coords };
    }),
  );
  const places = found.filter((p): p is FoundPlace => p !== null);
  // "X9PX+VX7, Rutsiro": the town after the code settles which one.
  const rest = plain(query.toUpperCase().replace(code, ""));
  const named = rest ? places.filter((p) => [p.district, p.near].some((n) => n && rest.includes(plain(n)))) : [];
  return named.length ? named : places;
}

/* ─── search ─────────────────────────────────────────────────────────── */

const plain = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Known without any search: offered on the Airport tab, and when the search service is down. */
export const AIRPORT_PLACE: FoundPlace = {
  name: "Kigali International Airport", district: "Kicukiro", near: "Kigali", kind: "airport", coords: KIGALI_AIRPORT,
};
const KNOWN: FoundPlace[] = [
  AIRPORT_PLACE,
  ...TOWNS.map(([name, lat, lon]): FoundPlace => ({ name, district: null, near: name, kind: "town", coords: [lat, lon] })),
];

/** Straight-from-Kigali estimate, only to tell two places with one name apart. */
export const kmFromKigali = (p: Point) => Math.round(roadDistanceKm(KIGALI, p));

/** Places in Rwanda for what was typed. Throws when the search service doesn't answer and we know no such town ourselves. */
export async function searchPlaces(query: string, signal: AbortSignal): Promise<FoundPlace[]> {
  try {
    return await searchMap(query, signal);
  } catch (err) {
    if (signal.aborted) throw err;
    const known = KNOWN.filter((p) => plain(p.name).includes(plain(query)));
    if (known.length) return known;
    throw err;
  }
}

async function searchMap(query: string, signal: AbortSignal): Promise<FoundPlace[]> {
  if (PLUS_CODE.test(query)) return searchPlusCode(query, signal);
  const features = await photon("api/", {
    q: query, lat: String(KIGALI[0]), lon: String(KIGALI[1]), limit: "15", bbox: "28.84,-2.86,30.92,-1.03",
  }, signal);
  const seen = new Set<string>();
  const places: FoundPlace[] = [];
  for (const f of features) {
    const p = fromFeature(f);
    if (!p) continue;
    const key = `${plain(p.name)}|${p.district ?? p.near}|${p.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push(p);
  }
  // Every district that has a place of this exact name keeps a spot in the short list.
  const same = places.filter((p) => plain(p.name) === plain(query));
  const firstOfDistrict = same.filter((p, i) => same.findIndex((o) => region(o) === region(p)) === i);
  return [...firstOfDistrict, ...places.filter((p) => !firstOfDistrict.includes(p))].slice(0, SHOWN);
}

const region = (p: FoundPlace) => p.district ?? p.near;

/** The name to ask about ("Which Mushubati?") when the list has it in more than one district; otherwise null. */
export function sharedName(places: readonly FoundPlace[]): string | null {
  for (const p of places) {
    if (places.some((o) => plain(o.name) === plain(p.name) && region(o) !== region(p))) return p.name;
  }
  return null;
}

/** The place at a point (the phone's own location), or null when the map knows nothing there. */
export async function placeAt(coords: Point): Promise<FoundPlace | null> {
  const [f] = await photon("reverse", { lat: String(coords[0]), lon: String(coords[1]) }, new AbortController().signal);
  const p = f ? fromFeature(f) : null;
  return p && { ...p, coords };
}
