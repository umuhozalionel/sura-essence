/**
 * Finding a place in Rwanda for the booking forms. Two sources, shown as one
 * list: our own (lib/rwanda-places.json, from OpenStreetMap:
 * scripts/build-places.mjs) and the shared Photon service, which knows more
 * but may not answer. Google plus codes work too. Browser side.
 *
 * Every result says which district it is in, because many places share a name:
 * there is a Mushubati in Muhanga and another in Rutsiro, 60 km apart.
 */
import { roadDistanceKm } from "./pricing";
import { KIGALI, KIGALI_AIRPORT, inRwanda, type Point } from "./road";

/** What a place is, for the small label beside its name. "other" shows none. */
export type PlaceKind = "town" | "hotel" | "health" | "school" | "worship" | "food" | "airport" | "transport" | "road" | "shop" | "park" | "hill" | "zone" | "other";

export type FoundPlace = {
  name: string;
  /** "Rutsiro" (without the word District), or null when the map doesn't say. */
  district: string | null;
  /** Only when that district has two places of this name: the sector or town this one is in. */
  sector?: string;
  /** The nearest district town, used when there is no district. */
  near: string;
  kind: PlaceKind;
  coords: Point;
};

export type PhotonFeature = {
  properties: {
    name?: string; street?: string; city?: string; locality?: string; county?: string; district?: string; countrycode?: string;
    osm_key?: string; osm_value?: string; type?: string;
  };
  geometry: { coordinates: [number, number] }; // [lon, lat]
};

const PHOTON = "https://photon.komoot.io";
const TIMEOUT_MS = 8000;
/** How long our own results wait for the shared service. */
const PATIENCE_MS = 1500;
/** Rows in the list. Places that share the typed name all get one, up to MOST. */
const SHOWN = 6;
const MOST = 12;
/** Two results with one name are the same place when they are this close. */
const SAME_PLACE_KM = 3;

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

const isHill = (key = "", value = "") => key === "natural" && (value === "peak" || value === "hill");

function kindOf(key = "", value = ""): PlaceKind {
  if (isHill(key, value)) return "hill";
  if (key === "boundary") return "zone";
  if (key === "place") return "town";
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
  if (!name || (p.countrycode && p.countrycode !== "RW") || !inRwanda(coords)) return null;
  // The middle of a whole district or province is nobody's destination.
  if (p.osm_key === "boundary" && /\b(district|province)\b/i.test(name)) return null;
  if (!isStop(p.osm_key, p.osm_value) && !isHill(p.osm_key, p.osm_value)) return null;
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

/** Known without any search: offered on the Airport tab. */
export const AIRPORT_PLACE: FoundPlace = {
  name: "Kigali International Airport", district: "Kicukiro", near: "Kigali", kind: "airport", coords: KIGALI_AIRPORT,
};
const KNOWN: FoundPlace[] = [AIRPORT_PLACE, { name: "Kigali", district: "Nyarugenge", near: "Kigali", kind: "town", coords: KIGALI }];

/** Straight-from-Kigali estimate, only to tell two places with one name apart. */
export const kmFromKigali = (p: Point) => Math.round(roadDistanceKm(KIGALI, p));

/** Places in Rwanda for what was typed. Throws when our list has none and the shared service doesn't answer. */
export async function searchPlaces(query: string, signal: AbortSignal): Promise<FoundPlace[]> {
  if (PLUS_CODE.test(query)) return searchPlusCode(query, signal);
  const asked = searchPhoton(query, signal);
  asked.catch(() => {}); // looked at below
  const all = await ourList();
  const ours = matching(query, all);
  // Shown once, together: a list that changes under a finger gets the wrong place picked.
  const theirs = ours.length ? await Promise.race([asked.catch(() => []), new Promise<Candidate[]>((done) => setTimeout(done, PATIENCE_MS, []))]) : await asked;
  signal.throwIfAborted();
  // The shared service also guesses at names that only sound similar: those are for when nothing has the typed one.
  // Where both have a place, ours stays: its pin, and so the price, must not depend on whether the service answered.
  const extra = theirs.map((x) => settle(x, all)).filter(({ place: p }) => !wrong.some(([name, ...pin]) => plain(name) === plain(p.name) && apartKm(pin, p.coords) < 1) && !ours.some(({ place: o }) =>
    plain(o.name) === plain(p.name) && o.kind === p.kind && apartKm(o.coords, p.coords) < SAME_PLACE_KM));
  if (ours.length) return arrange(query, matching(query, [...ours, ...extra]));
  // A misspelling the shared service saw through: every place of the name it means, from both.
  const guesses = extra.filter((x) => soundsLike(query, x));
  if (!guesses.length) return [];
  const { name } = guesses[0].place;
  return arrange(name, [...matching(name, all), ...guesses]);
}

const GENERIC = new Set("health centre center hospital clinic post school primary secondary hotel church market sector district road rd street st avenue ave rue de du la le".split(" "));

/** A misspelling is fine ("Mushubatti"), another place of the same kind is not: "Gihundwe Health" is not Gasheke Health Post. */
function soundsLike(query: string, { place: p, sector }: Candidate): boolean {
  const typed = plain(query).split(" ").filter((w) => !GENERIC.has(w));
  const has = plain([p.name, sector, p.district, p.near].filter(Boolean).join(" ")).split(" ");
  const inName = new Set(plain(p.name).split(" "));
  const near = (w: string, of: Iterable<string>) => [...of].some((o) => o.startsWith(w) || slips(w, o) <= (w.length > 6 ? 2 : w.length > 3 ? 1 : 0));
  return typed.every((w) => near(w, has)) && (!typed.length || typed.some((w) => near(w, inName)));
}

/** Letters to add, drop or change to make one word the other. */
function slips(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

/** The shared service sometimes leaves the district out: it is the one our nearest place is in. */
function settle(x: Candidate, all: readonly Candidate[]): Candidate {
  if (x.place.district) return x;
  let best: Candidate | null = null;
  for (const o of all) if (o.place.district && (!best || apartKm(o.place.coords, x.place.coords) < apartKm(best.place.coords, x.place.coords))) best = o;
  return best && apartKm(best.place.coords, x.place.coords) < SAME_PLACE_KM ? { ...x, place: { ...x.place, district: best.place.district } } : x;
}

type Candidate = { place: FoundPlace; sector?: string; /** Other names, as plain() writes them. */ aka?: readonly string[] };

let list: Promise<Candidate[]> | null = null;
/** Pins checked and found wrong (scripts/build-places.mjs): the shared service still has them. */
let wrong: [string, number, number][] = [];
/** Our own places, fetched once, at the first search. Without the file: only the city and the airport. */
const ourList = () => (list ??= import("./rwanda-places.json").then((m) => {
  const { areas, kinds, places, ...rest } = m.default as unknown as { wrong: typeof wrong; areas: string[]; kinds: string[]; places: [string, number, number, number, number, string?][] };
  wrong = rest.wrong;
  const all = places.map(([name, lat, lon, area, kind, aka]): Candidate => {
    const [district, sector] = areas[area].split("|");
    const [key, value] = kinds[kind].split("/");
    const coords: Point = [lat, lon];
    return { place: { name, district, near: nearestTown(coords), kind: kindOf(key, value), coords }, sector, aka: aka?.split("|") };
  });
  return [...KNOWN.map((place) => ({ place })), ...all];
}).catch(() => {
  list = null; // asked again at the next search
  return KNOWN.map((place) => ({ place }));
}));

/** What people mostly mean by a name, first: the town, then where cars stop, then the rest. */
const WEIGHT: PlaceKind[] = ["airport", "town", "zone", "transport", "hotel", "health", "park", "shop", "food", "school", "worship", "other", "road", "hill"];

/** Every typed word starts a word of the name; a word may also be the district or sector. Best match first. */
function matching(query: string, all: readonly Candidate[]): Candidate[] {
  const typed = plain(query);
  if (!typed) return [];
  const words = typed.split(" ");
  const rank = (x: Candidate): number | null => {
    const names = [plain(x.place.name), ...(x.aka ?? [])];
    if (names.includes(typed)) return 0;
    // A district by its name ("Rutsiro"): its towns and sectors, after the places called that.
    if ((x.place.kind === "town" || x.place.kind === "zone") && x.place.district && [plain(x.place.district), `${plain(x.place.district)} district`].includes(typed)) return 5;
    const where = ` ${plain(`${x.sector ?? ""} ${x.place.district ?? ""} district sector`)}`;
    let best: number | null = null;
    for (const name of names) {
      const inName = words.filter((w) => ` ${name}`.includes(` ${w}`));
      if (!inName.length || !` ${name}`.includes(` ${words[0]}`)) continue;
      if (inName.length < words.length && !words.every((w) => inName.includes(w) || where.includes(` ${w}`))) continue;
      const r = typed.startsWith(`${name} `) ? 1 : name.startsWith(typed) ? 2 : inName.length === words.length ? 3 : 4;
      if (best === null || r < best) best = r;
    }
    return best;
  };
  return all.flatMap((x) => { const r = rank(x); return r === null ? [] : [{ x, r }]; })
    .sort((a, b) => a.r - b.r || WEIGHT.indexOf(a.x.place.kind) - WEIGHT.indexOf(b.x.place.kind) || apartKm(a.x.place.coords, KIGALI) - apartKm(b.x.place.coords, KIGALI))
    .slice(0, 60).map(({ x }) => x);
}

async function searchPhoton(query: string, signal: AbortSignal): Promise<Candidate[]> {
  // Many: the box also covers parts of Uganda and Burundi, whose places are left out below.
  return candidates(await photon("api/", {
    q: query, lat: String(KIGALI[0]), lon: String(KIGALI[1]), limit: "50", bbox: "28.84,-2.86,30.92,-1.03",
  }, signal));
}

const apartKm = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) * 111;

/**
 * The list a customer picks from. Nobody may take one place for another of the same name, so every place
 * with the typed name is in it, first, and two in one district also say their sector.
 */
export const arrangePlaces = (query: string, features: readonly PhotonFeature[]): FoundPlace[] => arrange(query, candidates(features));

const candidates = (features: readonly PhotonFeature[]) => features.flatMap((f): Candidate[] => {
  const place = fromFeature(f);
  return place ? [{ place, sector: f.properties.city ?? f.properties.locality }] : [];
});

function arrange(query: string, all: readonly Candidate[]): FoundPlace[] {
  const same = (a: FoundPlace, b: FoundPlace) => plain(a.name) === plain(b.name) && district(a) === district(b);
  // The typed name, or that name with where it is: "Mushubati, Muhanga".
  const typed = plain(query);
  const isAsked = (p: FoundPlace, sector?: string) => {
    if (!typed.startsWith(`${plain(p.name)} `)) return false;
    const where = plain([sector, p.district, p.near, "district sector"].filter(Boolean).join(" ")).split(" ");
    return typed.slice(plain(p.name).length + 1).split(" ").every((word) => where.includes(word));
  };
  const isNamed = ({ place: p, sector, aka }: Candidate) => typed === plain(p.name) || aka?.includes(typed) || isAsked(p, sector);

  const kept: Candidate[] = [];
  for (const x of all) {
    // A hill stands for its area only when the map has no better place of that name in the district.
    if (x.place.kind === "hill" && (!isNamed(x) || all.some((o) => o.place.kind !== "hill" && same(o.place, x.place)))) continue;
    if (kept.some((o) => same(o.place, x.place) && o.place.kind === x.place.kind && apartKm(o.place.coords, x.place.coords) < SAME_PLACE_KM)) continue;
    kept.push(x);
  }
  const places = kept.map(({ place, sector }): FoundPlace => {
    const twin = kept.some((o) => same(o.place, place) && apartKm(o.place.coords, place.coords) >= SAME_PLACE_KM);
    const says = sector && ![plain(place.name), plain(district(place))].includes(plain(sector));
    return twin && says ? { ...place, sector } : place;
  });

  const named = places.filter((_, i) => isNamed(kept[i]));
  const first = named.filter((p, i) => named.findIndex((o) => region(o) === region(p)) === i);
  const list = [...first, ...places.filter((p) => !first.includes(p))];
  return list.slice(0, Math.min(MOST, Math.max(SHOWN, first.length)));
}

const district = (p: FoundPlace) => p.district ?? p.near;
const region = (p: FoundPlace) => `${district(p)}|${p.sector ?? ""}`;

/** The name to ask about ("Which Mushubati?") when the best match is in more than one area; otherwise null. */
export function sharedName(places: readonly FoundPlace[]): string | null {
  const [best] = places;
  return best && places.some((o) => plain(o.name) === plain(best.name) && region(o) !== region(best)) ? best.name : null;
}

/** The place at a point (the phone's own location), or null when the map knows nothing there. */
export async function placeAt(coords: Point): Promise<FoundPlace | null> {
  const [f] = await photon("reverse", { lat: String(coords[0]), lon: String(coords[1]) }, new AbortController().signal);
  const p = f ? fromFeature(f) : null;
  return p && { ...p, coords };
}
