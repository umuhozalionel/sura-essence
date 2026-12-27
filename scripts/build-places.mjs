/**
 * Rebuilds lib/rwanda-places.json, the booking forms' own list of places in Rwanda (read by lib/places.ts).
 * From OpenStreetMap through its free Overpass service: © OpenStreetMap contributors, ODbL.
 * Districts and sectors, with their borders, from Rwanda's Ministry of Health (Health Intelligence Center).
 *
 *   node scripts/build-places.mjs            fetch and write
 *   node scripts/build-places.mjs <folder>   keep the raw answers in <folder>, and reuse the ones already there
 *
 * Run it when new places are missing, a few times a year at most.
 */
import fs from "node:fs";
import path from "node:path";

const OUT = path.join(import.meta.dirname, "../lib/rwanda-places.json");
const CACHE = process.argv[2];
const RW = 'area["ISO3166-1"="RW"][admin_level=2]->.a;';
const SERVICES = ["https://overpass-api.de", "https://overpass.private.coffee"];

const TAGS = ["place", "amenity", "healthcare", "tourism", "office", "shop", "aeroway", "leisure", "historic", "building", "landuse", "natural", "highway", "railway", "man_made"];
/** Real points on the map, but nobody asks to be driven to one. */
const SKIP = /^(amenity\/(atm|bench|drinking_water|fountain|parking|parking_space|shelter|toilets|vending_machine|waste_basket|waste_disposal|water_point)|landuse\/(?!residential|commercial|industrial|retail)|natural\/(?!peak|hill|volcano|beach)|leisure\/(garden|pitch|swimming_pool)|man_made\/(?!works)|highway\/(?!bus_stop)|tourism\/information|place\/(country|state|region|county|district|sea|ocean))/;

async function ask(name, query) {
  const file = CACHE && path.join(CACHE, `${name}.json`);
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")).elements;
  for (const url of SERVICES) {
    const res = await fetch(`${url}/api/interpreter`, {
      method: "POST", body: new URLSearchParams({ data: `[out:json][timeout:90];${RW}${query}` }),
      headers: { "User-Agent": "places-list-builder/1.0" }, signal: AbortSignal.timeout(110_000),
    }).catch((err) => ({ ok: false, status: String(err) }));
    if (!res.ok) { console.warn(url, name, res.status); continue; }
    const body = await res.json();
    if (body.remark) { console.warn(url, name, body.remark); continue; } // cut short: a partial list would hide places
    if (file) fs.writeFileSync(file, JSON.stringify(body));
    return body.elements;
  }
  throw new Error(`No answer for ${name}`);
}

/** The 416 sectors, with their district and border. */
async function askSectors() {
  const file = CACHE && path.join(CACHE, "borders.json");
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")).features;
  const res = await fetch("https://huggingface.co/datasets/nhic/rwanda-spatial/resolve/main/rwa_adm3.geojson", { signal: AbortSignal.timeout(70_000) });
  if (!res.ok) throw new Error(`Borders: ${res.status}`);
  const body = await res.text();
  if (file) fs.writeFileSync(file, body);
  return JSON.parse(body).features;
}

/** Spellings people also use for a sector. */
const ALSO = { "Mageregere|Nyarugenge": "Mageragere", "Kibilizi|Nyanza": "Kibirizi", "Gishali|Rwamagana": "Gishari" };

/**
 * Health centres the map puts outside the sector they are named after, checked on 27 December 2026.
 * A pin: Wikidata's, which is inside that sector. null: left out, the sources disagree and nothing settles it.
 */
const CHECKED = {
  "Maraba Health Centre|Simbi": [-2.52288, 29.6351],
  "Nyarusange Health Centre|Mwendo": [-2.0921, 29.6838],
  "Mukura Health Centre|Tumba": null, // the right one is on the map as "Mukura Sector Health Centre"
  "Gihundwe Health Centre|Giheke": null,
  "Gisakura Health Centre|Bushekeri": null,
  "Kabatwa Health Centre|Kabatwa": null,
  "Chanika Security Office|Cyanika": null, // in Uganda, on the border
};

const named = TAGS.map((t) => `nwr(area.a)[name][${t}];`);
const cells = await ask("cells", "rel(area.a)[name][boundary=administrative][admin_level=9];out tags center qt;");
const points = [
  ...(await ask("points-1", `(${named.slice(0, 8).join("")});out tags center qt;`)),
  ...(await ask("points-2", `(${named.slice(8).join("")});out tags center qt;`)),
];

/* ─── which district and sector a point is in ─────────────────────────── */

const inRing = (ring, lat, lon) => {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
    if ((ay > lat) !== (by > lat) && lon < ((bx - ax) * (lat - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};
/** The first ring of each piece is its border, the others are holes. */
const contains = ({ pieces }, lat, lon) => pieces.some(([border, ...holes]) => inRing(border, lat, lon) && !holes.some((h) => inRing(h, lat, lon)));
const kmFrom = ({ pieces }, lat, lon) => Math.min(...pieces.flat(2).map(([x, y]) => Math.hypot(x - lon, y - lat) * 111));
const sectors = (await askSectors()).map(({ properties: p, geometry: g }) => ({
  name: p.ADM3_EN.trim(), district: p.ADM2_EN.trim(), pieces: g.type === "Polygon" ? [g.coordinates] : g.coordinates,
}));
const districts = [...new Set(sectors.map((s) => s.district))];
if (sectors.length !== 416 || districts.length !== 30) throw new Error(`${sectors.length} sectors and ${districts.length} districts instead of 416 and 30`);
/** The sector a point is in, or right beside (islands, a border drawn a little short). */
const sectorAt = (lat, lon) => {
  const inside = sectors.find((s) => contains(s, lat, lon));
  if (inside) return inside;
  const [near] = sectors.map((s) => ({ s, km: kmFrom(s, lat, lon) })).sort((a, b) => a.km - b.km);
  return near.km <= 1 ? near.s : null;
};

/** The middle of a sector's largest piece, always inside it. */
function middle(s) {
  let best = null;
  for (const [ring] of s.pieces) {
    const [ox, oy] = ring[0];
    let a = 0, x = 0, y = 0;
    for (let i = 1; i < ring.length; i++) {
      const [px, py] = ring[i - 1], [qx, qy] = ring[i], c = (px - ox) * (qy - oy) - (qx - ox) * (py - oy);
      a += c; x += (px + qx - 2 * ox) * c; y += (py + qy - 2 * oy) * c;
    }
    if (!best || Math.abs(a) > best.size) best = { size: Math.abs(a), lat: oy + y / (3 * a), lon: ox + x / (3 * a) };
  }
  if (contains(s, best.lat, best.lon)) return [best.lat, best.lon];
  // A bent sector: the closest spot around the middle that is inside.
  for (let d = 0.002; d < 0.2; d += 0.002) for (let k = 0; k < 16; k++) {
    const lat = best.lat + d * Math.sin((k * Math.PI) / 8), lon = best.lon + d * Math.cos((k * Math.PI) / 8);
    if (contains(s, lat, lon)) return [lat, lon];
  }
  throw new Error(`No middle for ${s.name}`);
}

/* ─── the list ────────────────────────────────────────────────────────── */

const plain = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const areas = [], kinds = [], places = [], wrong = [], seen = new Map();
const index = (list, value) => { const i = list.indexOf(value); return i < 0 ? list.push(value) - 1 : i; };

function add(tags, lat, lon, kind) {
  const name = tags.name.replace(/\s+/g, " ").trim();
  if (!plain(name) || name.length > 80) return;
  let sector = sectorAt(lat, lon);
  if (!sector) return;
  const checked = CHECKED[`${name}|${sector.name}`];
  // lib/places.ts drops this pin too when the shared search offers it.
  if (checked !== undefined) wrong.push([name, +lat.toFixed(5), +lon.toFixed(5)]);
  if (checked === null) return;
  if (checked) { [lat, lon] = checked; sector = sectorAt(lat, lon); }
  // The same place drawn twice (a point and its building).
  const key = plain(name), twins = seen.get(key) ?? [];
  if (twins.some((t) => t.kind.split("/")[0] === kind.split("/")[0] && Math.hypot(t.lat - lat, t.lon - lon) < 0.005)) return;
  seen.set(key, [...twins, { kind, lat, lon }]);
  const other = [...new Set([tags["name:en"], tags["name:rw"], tags["name:fr"], tags.alt_name, tags.short_name, tags.old_name]
    .flatMap((s) => s?.split(";") ?? []).map(plain).filter((s) => s && s !== key))].join("|");
  places.push([name, +lat.toFixed(5), +lon.toFixed(5), index(areas, `${sector.district}|${sector.name}`), index(kinds, kind), ...(other ? [other] : [])]);
}

for (const e of points) {
  const tag = TAGS.find((t) => e.tags[t] && !SKIP.test(`${t}/${e.tags[t]}`));
  const at = e.center ?? e;
  // The city as a whole has no one spot: lib/places.ts knows its centre.
  if (e.tags.place && plain(e.tags.name) === "kigali") continue;
  if (tag && !/^(country|state|region|county|district|sea|ocean)$/.test(e.tags.place ?? "")) add(e.tags, at.lat, at.lon, `${tag}/${e.tags[tag]}`);
}
// A sector or cell is its own place, unless the map also has the town it is named after.
const isTown = (kind) => /^(place|boundary)\//.test(kind);
for (const s of sectors) {
  const [lat, lon] = middle(s);
  const town = (seen.get(plain(s.name)) ?? []).some((t) => isTown(t.kind) && contains(s, t.lat, t.lon));
  if (!town) add({ name: s.name, alt_name: ALSO[`${s.name}|${s.district}`] }, lat, lon, "boundary/administrative");
}
for (const c of cells) if (!(seen.get(plain(c.tags.name)) ?? []).some((t) => isTown(t.kind) && Math.hypot(t.lat - c.center.lat, t.lon - c.center.lon) < 0.05)) add(c.tags, c.center.lat, c.center.lon, "boundary/administrative");
places.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
fs.writeFileSync(OUT, `{"source":"© OpenStreetMap contributors, ODbL; borders: Rwanda Ministry of Health","areas":${JSON.stringify(areas)},"kinds":${JSON.stringify(kinds)},"wrong":${JSON.stringify(wrong)},"places":[\n${places.map((p) => JSON.stringify(p)).join(",\n")}\n]}\n`);
console.log(`${places.length} places in ${sectors.length} sectors and ${districts.length} districts.`);
