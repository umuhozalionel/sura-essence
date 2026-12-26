/**
 * SURA Essence — pricing. THE single source of truth for every transport price
 * on the site: the booking form, the hero estimate, the Transfers table and
 * the landing-page cards all call `quote()` below. Every number lives in
 * DEFAULT_PRICING: change one there and it changes everywhere. The formulas
 * take the numbers as a PricingConfig, so the same maths can run on another
 * set of rates. The translation files only hold words.
 *
 * A trip is priced one of five ways:
 *
 *   1. Airport transfer    Flat rate per class, in and around Kigali. Driver included, no fuel
 *                          or daily maths. Further away it's priced as way 5.
 *
 *   2. City ride · Cab     Ride-hailing fare: base (covers the first 2 km) + per km after.
 *                          Driver included. No daily fees, no profit margin.
 *      City ride · Private Fractional day (see 3) for the hours the ride needs,
 *                          at least 3 hours, always with a driver.
 *
 *   3. Hourly hire         Fractional day, with or without a driver:
 *                            car base ÷ 8 per hour + service fee ÷ 8 per hour
 *                            + fuel + 30 % of (fuel + service fee)
 *                          3-hour minimum; anything up to 12 hours costs at most one day.
 *
 *   4. Long trip           Inter-city trips and full-day tours:
 *      (inter-city,          Total = car base × days + location surcharge
 *       full day)                  + service fee × days + fuel + profit
 *                            service fee  30,000/day Kigali, 50,000/day outside; 0 for self-drive
 *                            surcharge    once per trip outside Kigali (per class, see VEHICLES); never with a
 *                                         driver, whose service fee already pays for the car being away
 *                                         (Lionel, 6-7 Nov 2026: the car is paid once, and one way with a
 *                                         driver never costs more than the round trip)
 *                            fuel         km ÷ km-per-litre × the class's pump price
 *                                         (petrol or diesel, see FUEL_PRICE_RWF); 0 for EVs
 *                            profit       30 % of (fuel + service fee) — running costs only
 *                          One way, with a driver: the driver brings the car back empty,
 *                          so fuel is charged for twice the distance.
 *                          One way, self-drive: fuel for the distance once, plus a flat
 *                          VEHICLE_RECOVERY_FEE to collect the car.
 *
 *   5. Out of town         Any ride that leaves Kigali (further than outOfTown.cityKm, or starting
 *      (Lionel,            or ending outside it). The car starts and ends in Kigali, so every km it
 *       26 Dec 2026)       drives and every hour the driver is away counts:
 *                            hours   car km ÷ roadKmPerHour + extraHours, rounded up
 *                            days    hours ÷ hoursInRateDay, one day at most; past maxHoursPerDay
 *                                    hours, whole days
 *                            total   (car base + outside service fee) × days + fuel for the car km
 *                                    + 15 % of (fuel + service fee), outOfTown.profitMargin
 *                          A Cab goes up to outOfTown.taxiMaxKm, and each km after cityKm counts
 *                          twice (the empty drive back). Further than that it's a Private ride.
 *                          One-way prices of the destinations below use this rule too.
 *                          Late departure, in the holiday season only, and not when Admin marked
 *                          one of our own cars as free that day (see CarDays): a trip out of Kigali,
 *                          its ride back, or an hourly hire, that ends after outOfTown.backByHour
 *                          pays the car base for one more day (only the car). Never a Cab, an airport
 *                          transfer or a ride inside Kigali. See lateBy().
 *
 * Holiday season (Lionel, 26 Dec 2026): for travel from 5 December to 5 January, every year, the
 * car base above counts `holiday.carTimes` times (2). Only the car: not fuel, the driver, or flat
 * fares (airport, Cab). It goes by the travel date. See holidayPricing().
 *
 * Every grand total is rounded UP to the nearest ROUND_TOTAL_TO_RWF.
 * Customers only ever see the grand total. All amounts are Rwandan francs (RWF).
 */

/* ─── The numbers: PricingConfig and DEFAULT_PRICING ────────────────── */

export type CabBand = "standard" | "executive" | "premium";
export type CabFare = { base: number; includedKm: number; perKm: number };

/** What a class costs. What it is (body, fuel, seats…) stays in VEHICLE_CLASSES below. */
export type VehicleRates = {
  /** Car base price per day, RWF. */
  basePrice: number;
  /** Flat airport transfer price, driver included, RWF. */
  airportRate: number;
  /** Added once per trip outside Kigali, RWF. */
  outsideSurcharge: number;
};

/**
 * Every number the formulas use. Only numbers: one entry per existing vehicle
 * class (Record<VehicleId, …> rejects a missing or extra class at compile time).
 */
export type PricingConfig = {
  /** Pump price per litre, RWF. Electric classes pay no fuel. */
  fuelPricePerLitre: { petrol: number; diesel: number };
  /** Fuel economy by body type, km per litre. */
  kmPerLitre: Record<BodyType, number>;
  /** Markup on running costs only: profit = (fuel cost + service fee) × profitMargin. Trips outside Kigali: outOfTown.profitMargin. */
  profitMargin: number;
  /** Driver service fee per day. Charged only when the trip is with a driver. */
  serviceFeePerDay: Record<Zone, number>;
  /** Self-drive, one way: flat fee for our staff to collect the car. */
  vehicleRecoveryFee: number;
  /** Customer totals are rounded UP to this many francs (1 = no rounding). */
  roundTotalTo: number;
  hourly: {
    /** The day rate covers this many hours: one hour costs 1/hoursInRateDay of the day's car base and service fee. */
    hoursInRateDay: number;
    /** Shortest booking billed for Private rides and hourly hire. */
    minBilledHours: number;
    /** Longest hourly booking. Anything from hoursInRateDay up to this is billed as one full day. */
    maxHoursPerDay: number;
    /** Hourly hire has no fixed route: assume this many km of driving per hour (for fuel). */
    kmPerHour: number;
  };
  /** Rides that leave Kigali: see way 5 above. */
  outOfTown: {
    /** Rides up to this many km, between places this close to central Kigali, are city rides. */
    cityKm: number;
    /** The furthest a Cab goes, km one way. */
    taxiMaxKm: number;
    /** Real driving speed on Rwanda's roads. */
    roadKmPerHour: number;
    /** Hours added for the pickup, waiting and rest. */
    extraHours: number;
    /** Rented cars go back to their owner by this hour (23 = 23:00): a long trip that ends later counts a second day of the car. */
    backByHour: number;
    /** Closer than this, km one way, an electric car is suggested; further, on hilly roads, a hybrid SUV. */
    electricMaxKm: number;
    /** The markup for every trip outside Kigali, in place of profitMargin (Lionel, 26 Dec 2026: 15 %). */
    profitMargin: number;
  };
  /** The season when cars cost more, every year. Both days count, and it may run over New Year. */
  holiday: {
    /** 1 = the season switches on by itself every year, 0 = never. */
    on: number;
    /** The car base price is multiplied by this. */
    carTimes: number;
    fromMonth: number;
    fromDay: number;
    toMonth: number;
    toDay: number;
  };
  /** Ride-hailing fares: `base` covers the first `includedKm`, then `perKm` for every km after. */
  cabFares: Record<CabBand, CabFare>;
  vehicleRates: Record<VehicleId, VehicleRates>;
  /** Days without a free car of our own (Admin → Fleet & rates). Joined to the rates when they're read, never stored with them. */
  carDays?: CarDays;
};

type DayCars = Partial<Record<string, VehicleId[]>>;
/**
 * What Admin marked, per day and class:
 *   taken   none of our own is free: a Movana ride costs `extra` more, once per booking
 *   ours    one of our own is free: it can come back at any hour (see lateDeparture in booking-request.ts)
 *   neither nobody marked it: no extra, but it may have to be rented, so it goes back like a rented one
 */
export type CarDays = { extra: number; taken: DayCars; ours?: DayCars };
export type CarDayState = "ours" | "taken" | "unmarked";
export const carDayState = (vehicleId: string, date: string, days: CarDays | undefined): CarDayState =>
  days?.taken[date]?.includes(vehicleId as VehicleId) ? "taken" : days?.ours?.[date]?.includes(vehicleId as VehicleId) ? "ours" : "unmarked";
/** Lionel, 26 Dec 2026. Admin can change it. */
export const DEFAULT_NO_CAR_EXTRA = 15_000;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/** Today's rates. Frozen, because the browser and the server share this one copy. */
export const DEFAULT_PRICING: PricingConfig = deepFreeze({
  /**
   * Pump prices per litre, per RURA's current market rates (petrol confirmed by the
   * owner on 28 Sep 2026, diesel on 30 Sep 2026). Update when RURA announces a change. Each vehicle class
   * says which fuel it runs on (VEHICLES → fuel), and its quotes use that price.
   */
  fuelPricePerLitre: { petrol: 2938, diesel: 2927 },
  // hybrid: counted like a petrol SUV until its real figure is entered in Admin.
  kmPerLitre: { sedan: 10, van: 10, suv: 7, bus: 7, hybrid: 7 },
  profitMargin: 0.3,
  serviceFeePerDay: { kigali: 30_000, outside: 50_000 },
  vehicleRecoveryFee: 50_000,
  roundTotalTo: 100,
  hourly: { hoursInRateDay: 8, minBilledHours: 3, maxHoursPerDay: 12, kmPerHour: 15 },
  outOfTown: { cityKm: 25, taxiMaxKm: 40, roadKmPerHour: 45, extraHours: 2, backByHour: 23, electricMaxKm: 100, profitMargin: 0.15 },
  holiday: { on: 1, carTimes: 2, fromMonth: 12, fromDay: 5, toMonth: 1, toDay: 5 },
  cabFares: {
    standard:  { base: 5_000,  includedKm: 2, perKm: 1_000 },
    executive: { base: 10_000, includedKm: 2, perKm: 1_500 },
    premium:   { base: 15_000, includedKm: 2, perKm: 2_500 },
  },
  vehicleRates: {
    sedan:          { basePrice: 40_000,  airportRate: 25_000,  outsideSurcharge: 10_000 },
    suv:            { basePrice: 80_000,  airportRate: 35_000,  outsideSurcharge: 50_000 },
    premium_suv:    { basePrice: 250_000, airportRate: 50_000,  outsideSurcharge: 50_000 },
    luxury_suv:     { basePrice: 350_000, airportRate: 50_000,  outsideSurcharge: 50_000 },
    van:            { basePrice: 150_000, airportRate: 50_000,  outsideSurcharge: 0 },
    bus:            { basePrice: 450_000, airportRate: 100_000, outsideSurcharge: 0 },
    electric_sedan: { basePrice: 100_000, airportRate: 35_000,  outsideSurcharge: 50_000 },
    electric_suv:   { basePrice: 150_000, airportRate: 35_000,  outsideSurcharge: 50_000 },
    // No price yet: customers don't see it until one is entered in Admin (isOffered).
    hybrid_suv:     { basePrice: 0,       airportRate: 0,       outsideSurcharge: 0 },
  },
});

/* The names the rest of the site already imports: each one reads DEFAULT_PRICING. */

export const PETROL_PRICE_RWF = DEFAULT_PRICING.fuelPricePerLitre.petrol;
export const DIESEL_PRICE_RWF = DEFAULT_PRICING.fuelPricePerLitre.diesel;
export const PROFIT_MARGIN = DEFAULT_PRICING.profitMargin;
export const SERVICE_FEE_PER_DAY: Record<Zone, number> = DEFAULT_PRICING.serviceFeePerDay;
export const VEHICLE_RECOVERY_FEE = DEFAULT_PRICING.vehicleRecoveryFee;
export const ROUND_TOTAL_TO_RWF = DEFAULT_PRICING.roundTotalTo;
export const HOURS_IN_RATE_DAY = DEFAULT_PRICING.hourly.hoursInRateDay;
export const MIN_BILLED_HOURS = DEFAULT_PRICING.hourly.minBilledHours;
export const MAX_HOURS_PER_DAY = DEFAULT_PRICING.hourly.maxHoursPerDay;
export const HIRE_KM_PER_HOUR = DEFAULT_PRICING.hourly.kmPerHour;
export const CAB_FARES: Record<CabBand, CabFare> = DEFAULT_PRICING.cabFares;

/** Hour options offered for hourly hire. */
export const HIRE_HOUR_OPTIONS = [3, 4, 5, 6, 8, 10, 12] as const;

/* ─── Vehicle classes ───────────────────────────────────────────────── */

export type Zone = "kigali" | "outside";
export type BodyType = "sedan" | "suv" | "van" | "bus" | "hybrid";

/** What a vehicle class runs on. Electric classes have no fuel cost. */
export type FuelType = "petrol" | "diesel" | "electric";

/** Price per litre for each fuel, RWF. */
export const FUEL_PRICE_RWF: Record<Exclude<FuelType, "electric">, number> = DEFAULT_PRICING.fuelPricePerLitre;

/** Fuel economy by body type (km per litre). Electric cars don't use this: their fuel cost is 0. */
export const KM_PER_LITRE: Record<BodyType, number> = DEFAULT_PRICING.kmPerLitre;

export type VehicleId =
  | "sedan"
  | "suv"
  | "premium_suv"
  | "luxury_suv"
  | "van"
  | "bus"
  | "electric_sedan"
  | "electric_suv"
  | "hybrid_suv";

/** What a vehicle class is. What it costs comes from PricingConfig.vehicleRates. */
type VehicleClass = {
  id: VehicleId;
  body: BodyType;
  /** Petrol or diesel: fuel is charged at that price. Electric: fuel cost is 0 (charging is covered by the base price). */
  fuel: FuelType;
  /** Cab fare band for city rides. null = no cab service in this class (it's booked as Private). */
  cab: CabBand | null;
  /** false = with driver only: self-drive isn't offered for this class. */
  selfDrive: boolean;
  /** Passengers the car takes, not counting the driver. */
  maxPassengers: number;
  /** Icon name from lib/icons.ts. */
  icon: string;
};

export type Vehicle = VehicleClass & VehicleRates;

/** Order here = order on the site. Names and descriptions live in messages/*.json. */
const VEHICLE_CLASSES: readonly VehicleClass[] = [
  { id: "sedan",          body: "sedan", fuel: "petrol",   cab: "standard",  selfDrive: true,  maxPassengers: 4,  icon: "car" },      // Prius, Altis
  { id: "suv",            body: "suv",   fuel: "petrol",   cab: "executive", selfDrive: true,  maxPassengers: 6,  icon: "activity" }, // Sorento, RAV4
  { id: "premium_suv",    body: "suv",   fuel: "diesel",   cab: "premium",   selfDrive: false, maxPassengers: 6,  icon: "star" },     // V8, Land Cruiser, Fortuner, Lexus
  { id: "luxury_suv",     body: "suv",   fuel: "petrol",   cab: "premium",   selfDrive: false, maxPassengers: 4,  icon: "crown" },    // G-Wagon, Range Rover
  { id: "van",            body: "van",   fuel: "diesel",   cab: "premium",   selfDrive: true,  maxPassengers: 10, icon: "users" },    // Van / mini-bus
  { id: "bus",            body: "bus",   fuel: "diesel",   cab: null,        selfDrive: false, maxPassengers: 40, icon: "bus" },      // Coach
  { id: "electric_sedan", body: "sedan", fuel: "electric", cab: "executive", selfDrive: true,  maxPassengers: 4,  icon: "zap" },
  { id: "electric_suv",   body: "suv",   fuel: "electric", cab: "executive", selfDrive: true,  maxPassengers: 4,  icon: "zap" },
  { id: "hybrid_suv",     body: "hybrid", fuel: "petrol",  cab: "executive", selfDrive: true,  maxPassengers: 4,  icon: "activity" }, // hidden until priced
];

const withRates = (cfg: PricingConfig) => (c: VehicleClass): Vehicle => ({ ...c, ...cfg.vehicleRates[c.id] });

/** Every class with today's rates, in display order. */
export const VEHICLES: readonly Vehicle[] = VEHICLE_CLASSES.map(withRates(DEFAULT_PRICING));

export const DEFAULT_VEHICLE: VehicleId = "sedan";

/** A class with the rates from `cfg`. Unknown ids get the first class, as before. */
export function getVehicle(id: string, cfg: PricingConfig = DEFAULT_PRICING): Vehicle {
  if (cfg === DEFAULT_PRICING) return VEHICLES.find((v) => v.id === id) ?? VEHICLES[0];
  return withRates(cfg)(VEHICLE_CLASSES.find((c) => c.id === id) ?? VEHICLE_CLASSES[0]);
}

/** Can customers book this class? Not while its day price or airport price is still 0. */
export function isOffered(id: string, cfg: PricingConfig = DEFAULT_PRICING): boolean {
  const rates = (cfg.vehicleRates as Partial<Record<string, VehicleRates>>)[id];
  return rates !== undefined && rates.basePrice > 0 && rates.airportRate > 0;
}

/** Can this class be booked without a driver? (Premium SUV, Luxury SUV and Coach can't.) */
export function canSelfDrive(vehicleId: string): boolean {
  return getVehicle(vehicleId).selfDrive;
}

/** Can this class be booked as a Cab? (Coach can't — it's booked as a Private ride.) */
export function canBookCab(vehicleId: string): boolean {
  return getVehicle(vehicleId).cab !== null;
}

/* ─── Distances ─────────────────────────────────────────────────────── */

export type Destination = {
  id: string;
  /** One-way road distance from Kigali, km. For a loop: km driven per day. */
  km: number;
  zone: Zone;
  /** A loop ends where it started (the Kigali city tour): never "one way". */
  loop?: boolean;
  /** [lat, lon] — used by the maps. */
  coords: [number, number];
};

/**
 * Fixed distance matrix: one-way road km from Kigali. Fuel for these trips is
 * calculated from these numbers, so keep them accurate. Names live in
 * messages/*.json (BookingForm.sites, Transfers.routes.items).
 */
export const DESTINATIONS: readonly Destination[] = [
  { id: "kigali",    km: 50,  zone: "kigali",  loop: true, coords: [-1.9441, 30.0619] }, // full-day city tour
  { id: "kayonza",   km: 75,  zone: "outside", coords: [-1.9000, 30.5000] },
  { id: "musanze",   km: 95,  zone: "outside", coords: [-1.4990, 29.6340] },
  { id: "volcanoes", km: 105, zone: "outside", coords: [-1.4748, 29.4831] }, // Kinigi park HQ
  { id: "bisate",    km: 110, zone: "outside", coords: [-1.5203, 29.5031] },
  { id: "akagera",   km: 110, zone: "outside", coords: [-1.8833, 30.7167] },
  { id: "huye",      km: 130, zone: "outside", coords: [-2.6000, 29.7333] },
  { id: "karongi",   km: 140, zone: "outside", coords: [-2.1583, 29.3400] },
  { id: "gishwati",  km: 150, zone: "outside", coords: [-1.8333, 29.3833] },
  { id: "rubavu",    km: 155, zone: "outside", coords: [-1.6935, 29.2599] },
  { id: "nyungwe",   km: 225, zone: "outside", coords: [-2.4639, 29.2031] },
  { id: "rusizi",    km: 250, zone: "outside", coords: [-2.4847, 28.9075] },
];

export function getDestination(id: string): Destination | undefined {
  return DESTINATIONS.find((d) => d.id === id);
}

/** Destinations on the Transfers page, in display order. */
export const TRANSFER_ROUTE_IDS = ["musanze", "akagera", "huye", "rubavu", "rusizi", "kayonza"] as const;

/** Destinations offered in the hero's quick estimate. */
export const HERO_DESTINATION_IDS = ["volcanoes", "akagera", "nyungwe", "rubavu", "huye"] as const;

/** A typical Kigali A-to-B ride, for examples. A booking is never priced on it. */
export const CITY_RIDE_DEFAULT_KM = 10;
/** Straight-line distance × this ≈ road distance (Kigali's roads wind round the hills). */
export const ROAD_DISTANCE_FACTOR = 1.4;

/** Road distance between two points, km (straight line × ROAD_DISTANCE_FACTOR). */
export function roadDistanceKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)) * ROAD_DISTANCE_FACTOR;
}

/** Road distance along a route: pickup → stops… → drop-off. */
export function routeDistanceKm(points: [number, number][]): number {
  let km = 0;
  for (let i = 1; i < points.length; i++) km += roadDistanceKm(points[i - 1], points[i]);
  return km;
}

/**
 * Days the car is booked: 1, or — for a return trip with a later return
 * date — every calendar day from departure to return.
 */
export function serviceDays(date?: string, returnDate?: string, returnTrip?: boolean): number {
  if (!returnTrip || !date || !returnDate) return 1;
  const start = Date.parse(`${date}T00:00:00Z`);
  const end = Date.parse(`${returnDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 1;
  return Math.round((end - start) / 86_400_000) + 1;
}

/* ─── Holiday season ────────────────────────────────────────────────── */

/** Today's date in Rwanda (UTC+2 all year), YYYY-MM-DD. */
export const todayInRwanda = () => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);

/** Is this day (YYYY-MM-DD) in the season when cars cost more? */
export function inHoliday(date: string, cfg: PricingConfig = DEFAULT_PRICING): boolean {
  const h = cfg.holiday;
  if (!h.on || h.carTimes === 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = Number(date.slice(5, 7)) * 100 + Number(date.slice(8, 10));
  const from = h.fromMonth * 100 + h.fromDay;
  const to = h.toMonth * 100 + h.toDay;
  return from <= to ? day >= from && day <= to : day >= from || day <= to;
}

/** The rates for a car used on these days: each day in the season counts its car base `carTimes` times. */
export function holidayPricing(dates: readonly string[], cfg: PricingConfig = DEFAULT_PRICING): PricingConfig {
  const days = dates.filter((d) => inHoliday(d, cfg)).length;
  if (days === 0) return cfg;
  const times = 1 + (cfg.holiday.carTimes - 1) * (days / dates.length);
  const vehicleRates = Object.fromEntries(
    Object.entries(cfg.vehicleRates).map(([id, r]) => [id, { ...r, basePrice: r.basePrice * times }]),
  ) as PricingConfig["vehicleRates"];
  return { ...cfg, vehicleRates };
}

/* ─── Trips: what gets priced ───────────────────────────────────────── */

export type CityRideMode = "cab" | "private";
export const CITY_RIDE_MODES: readonly CityRideMode[] = ["cab", "private"];

export type Trip =
  /** Airport transfer. legs: 1 = one way, 2 = there and back. */
  | { kind: "airport"; legs: 1 | 2 }
  /**
   * A ride that leaves Kigali. carKm is everything the car drives, from Kigali and back;
   * days: whole days the car is kept (0 = only the hours it needs); minHours: hours booked, at least.
   */
  | {
      kind: "outOfTown"; mode: CityRideMode; distanceKm: number; carKm: number; legs: 1 | 2;
      days: number; minHours: number; hire: boolean;
      /** It leaves too late to be back the same day (lateDeparture), or its ride back does (lateReturn). */
      late?: boolean;
      lateBack?: boolean;
    }
  /** Kigali A-to-B ride, as a Cab or a Private ride. distanceKm is one leg. */
  | { kind: "cityRide"; mode: CityRideMode; distanceKm: number; legs: 1 | 2 }
  /** The car by the hour, in Kigali. */
  | { kind: "hourly"; hours: number; withDriver: boolean; late?: boolean }
  /** Inter-city trip or full-day tour. distanceKm is what the customer travels. */
  | { kind: "long"; zone: Zone; distanceKm: number; days: number; oneWay: boolean; withDriver: boolean; late?: boolean };

type ReturnOption = { returnTrip?: boolean };
type DriverOption = { withDriver?: boolean };
export type LongTripOptions = ReturnOption & DriverOption & { days?: number };

export const trips = {
  /** Airport transfer — flat rate. */
  airport({ returnTrip = false }: ReturnOption = {}): Trip {
    return { kind: "airport", legs: returnTrip ? 2 : 1 };
  },

  /** City ride, A to B. Pass the route distance once both addresses are known. */
  cityRide(mode: CityRideMode, distanceKm?: number | null, { returnTrip = false }: ReturnOption = {}): Trip {
    return { kind: "cityRide", mode, distanceKm: distanceKm ?? CITY_RIDE_DEFAULT_KM, legs: returnTrip ? 2 : 1 };
  },

  /** Hourly hire in Kigali (3–12 hours). */
  hourly(hours: number, { withDriver = true }: DriverOption = {}): Trip {
    return { kind: "hourly", hours, withDriver };
  },

  /** A trip to a destination in the distance matrix (the zone comes from the matrix). */
  destination(id: string, { withDriver = true, returnTrip = false, days = 1 }: LongTripOptions = {}): Trip | null {
    const d = getDestination(id);
    if (!d) return null;
    const n = Math.max(1, Math.ceil(days));
    if (d.loop) {
      // A tour ends where it started: one loop a day, and never "one way".
      return { kind: "long", zone: d.zone, distanceKm: d.km * n, days: n, oneWay: false, withDriver };
    }
    // One way with a driver: the same rule as a ride there on the booking form.
    if (withDriver && !returnTrip && n === 1 && d.zone === "outside") {
      return { kind: "outOfTown", mode: "private", distanceKm: d.km, carKm: d.km * 2, legs: 1, days: 0, minHours: 0, hire: false };
    }
    return {
      kind: "long",
      zone: d.zone,
      distanceKm: d.km * (returnTrip ? 2 : 1),
      days: n,
      oneWay: !returnTrip,
      withDriver,
    };
  },
};

/* ─── The calculation ───────────────────────────────────────────────── */

export type PricingMethod = "airport" | "cab" | "private" | "hourly" | "long";

export type Quote = {
  /** The grand total — the only figure customers see. */
  total: number;
  /** How it was priced. A Cab request in a class without cab fares is priced as "private". */
  method: PricingMethod;
  zone: Zone;
  /** Whether a driver is included. Always true for classes that are with-driver only. */
  withDriver: boolean;
  /** Km the customer travels (the driver's empty drive back isn't counted here). null for airport transfers. */
  distanceKm: number | null;
  /** Days billed — a fraction for Private rides and hourly hire (3 h = 0.375). null for flat fares. */
  days: number | null;
  /** Hours billed, for Private rides and hourly hire. */
  hours: number | null;
  /** A second day of the car is in the price, because the trip leaves late. */
  lateDay?: boolean;
  /** One more day of the car is in the price, because the ride back ends late. */
  lateBack?: boolean;
  /** There and back on different days, priced as two separate rides: the car goes home in between. */
  twoRides?: boolean;
  /** In the total: none of our own cars of this class is free on the travel dates (withCarDays). */
  noCarExtra?: number;
  /** Internal breakdown for staff and testing. Never show it to customers. */
  breakdown: {
    /** Airport flat rate or cab fare. */
    fare: number;
    carBase: number;
    locationSurcharge: number;
    serviceFee: number;
    fuelCost: number;
    profit: number;
    recoveryFee: number;
  };
};

type Breakdown = Quote["breakdown"];
const NO_COSTS: Breakdown = { fare: 0, carBase: 0, locationSurcharge: 0, serviceFee: 0, fuelCost: 0, profit: 0, recoveryFee: 0 };

/** Price per litre this class pays (petrol or diesel), or null for electric classes. */
export function fuelPriceFor(vehicle: Pick<Vehicle, "fuel">, cfg: PricingConfig = DEFAULT_PRICING): number | null {
  return vehicle.fuel === "electric" ? null : cfg.fuelPricePerLitre[vehicle.fuel];
}

/** Fuel for `km` of driving, at the class's own fuel price. Electric cars: 0. */
function fuelCostFor(km: number, vehicle: Vehicle, cfg: PricingConfig): number {
  const pricePerLitre = fuelPriceFor(vehicle, cfg);
  if (pricePerLitre === null) return 0;
  return (Math.max(0, km) / cfg.kmPerLitre[vehicle.body]) * pricePerLitre;
}

function roundUpTotal(amount: number, cfg: PricingConfig): number {
  const step = Math.max(1, cfg.roundTotalTo);
  // The small epsilon stops floating-point noise (e.g. 136000.00000001) rounding up a whole step.
  return Math.ceil(amount / step - 1e-9) * step;
}

function withTotal(q: Omit<Quote, "total">, cfg: PricingConfig): Quote {
  const b = q.breakdown;
  const raw = b.fare + b.carBase + b.locationSurcharge + b.serviceFee + b.fuelCost + b.profit + b.recoveryFee;
  return { ...q, total: roundUpTotal(raw, cfg) };
}

/** None of our own cars of this class is free on one of these days, so the car is surely rented. */
export const isRented = (vehicleId: string, dates: readonly string[], cfg: PricingConfig = DEFAULT_PRICING): boolean =>
  dates.some((d) => carDayState(vehicleId, d, cfg.carDays) === "taken");

/** The extra for a class on these days: once, if none of our own is free on any of them. 0: there is one. */
export const noCarExtra = (vehicleId: string, dates: readonly string[], cfg: PricingConfig = DEFAULT_PRICING): number =>
  isRented(vehicleId, dates, cfg) ? cfg.carDays!.extra : 0;

/** A quote with that extra in its total. Never on a Cab (Lionel, 26 Dec 2026). It's a flat amount: the holiday season doesn't double it. */
export function withCarDays(q: Quote, vehicleId: string, dates: readonly string[], cfg: PricingConfig = DEFAULT_PRICING): Quote {
  const extra = q.method === "cab" ? 0 : noCarExtra(vehicleId, dates, cfg);
  return extra ? { ...q, total: roundUpTotal(q.total + extra, cfg), noCarExtra: extra } : q;
}

/** Hours actually billed: at least the minimum (3), at most the daily maximum (12). */
export function billedHours(hours: number, cfg: PricingConfig = DEFAULT_PRICING): number {
  const { minBilledHours, maxHoursPerDay } = cfg.hourly;
  const h = Number.isFinite(hours) ? Math.ceil(hours) : minBilledHours;
  return Math.min(Math.max(h, minBilledHours), maxHoursPerDay);
}

/** Share of the day rate billed for `hours`: 1/8 per hour, never more than one day. */
export function dayFraction(hours: number, cfg: PricingConfig = DEFAULT_PRICING): number {
  return Math.min(billedHours(hours, cfg) / cfg.hourly.hoursInRateDay, 1);
}

/** Fractional-day price, used by Private city rides and hourly hire (Kigali). */
function fractionalQuote(
  method: "private" | "hourly",
  vehicle: Vehicle,
  hours: number,
  distanceKm: number,
  withDriver: boolean,
  legs: number,
  cfg: PricingConfig,
  late = false,
): Quote {
  const fraction = dayFraction(hours, cfg) * legs;
  const carBase = vehicle.basePrice * (fraction + (late ? 1 : 0));
  const serviceFee = withDriver ? cfg.serviceFeePerDay.kigali * fraction : 0;
  const fuelCost = fuelCostFor(distanceKm * legs, vehicle, cfg);
  const profit = (fuelCost + serviceFee) * cfg.profitMargin;
  return withTotal({
    method,
    zone: "kigali",
    withDriver,
    distanceKm: distanceKm * legs,
    days: fraction + (late ? 1 : 0),
    hours: billedHours(hours, cfg) * legs,
    ...(late && { lateDay: true }),
    breakdown: { ...NO_COSTS, carBase, serviceFee, fuelCost, profit },
  }, cfg);
}

/**
 * How fast the road really goes, on average: Batsinda to Rutsiro takes about 3 h 13 for 123 km. For the time customers
 * see and for when a car is back (Lionel, 26 Dec 2026). Prices keep counting hours at outOfTown.roadKmPerHour.
 */
export const REAL_KM_PER_HOUR = 38;

/** A self-drive car is handed over against this refundable caution. The team collects it: it's never in a price. */
export const SELF_DRIVE_CAUTION_RWF = 100_000;

/** Hours the driver is away for `carKm` of driving out of town. */
export function hoursAway(carKm: number, cfg: PricingConfig = DEFAULT_PRICING): number {
  const { roadKmPerHour, extraHours } = cfg.outOfTown;
  return Math.max(cfg.hourly.minBilledHours, Math.ceil(carKm / roadKmPerHour + extraHours - 1e-9));
}

/** "13:30" as hours (13.5), or null. */
export const clockHours = (time: string | undefined): number | null => {
  const at = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return at ? Number(at[1]) + Number(at[2]) / 60 : null;
};

/**
 * Does something starting at `time` ("13:00") and lasting `hours` end after a rented car has to be back
 * (outOfTown.backByHour)? leaveBy: the latest start that doesn't, on the half hour ("12:30"), or null when
 * that isn't after `notBefore`. null: it's in time, or has no time yet.
 */
export function lateBy(time: string | undefined, hours: number, cfg: PricingConfig = DEFAULT_PRICING, notBefore = 0): { leaveBy: string | null } | null {
  const at = clockHours(time);
  const latest = cfg.outOfTown.backByHour - hours;
  if (at === null || at <= latest + 1e-9) return null;
  const half = Math.floor(latest * 2 + 1e-9);
  return { leaveBy: half / 2 < notBefore ? null : `${String(Math.floor(half / 2)).padStart(2, "0")}:${half % 2 ? "30" : "00"}` };
}

/** Does a Cab go there? Half the car's km is how far away the trip takes it. */
export const cabReaches = (carKm: number, cfg: PricingConfig = DEFAULT_PRICING) => carKm / 2 <= cfg.outOfTown.taxiMaxKm;

function outOfTownQuote(trip: Extract<Trip, { kind: "outOfTown" }>, vehicle: Vehicle, cfg: PricingConfig): Quote {
  const carKm = Math.max(0, trip.carKm);
  const distanceKm = trip.distanceKm * trip.legs;

  if (trip.mode === "cab" && vehicle.cab && cabReaches(carKm, cfg)) {
    const f = cfg.cabFares[vehicle.cab];
    const km = carKm / 2;
    const beyond = Math.max(0, km - cfg.outOfTown.cityKm);
    const perRide = f.base + (Math.max(0, km - beyond - f.includedKm) + beyond * 2) * f.perKm;
    return withTotal({
      method: "cab", zone: "outside", withDriver: true, distanceKm, days: null, hours: null,
      breakdown: { ...NO_COSTS, fare: perRide * trip.legs },
    }, cfg);
  }

  const { hoursInRateDay, maxHoursPerDay } = cfg.hourly;
  const hours = Math.max(hoursAway(carKm, cfg), trip.minHours);
  const needed = hours > maxHoursPerDay ? Math.ceil(hours / maxHoursPerDay) : Math.min(1, hours / hoursInRateDay);
  // `late`: one more day of the car itself; the driver and the fuel stay the same.
  const price = (days: number, times: number, late = false, lateBack = false) => {
    const more = (late ? 1 : 0) + (lateBack ? 1 : 0);
    const serviceFee = cfg.serviceFeePerDay.outside * days * times;
    const fuelCost = fuelCostFor(carKm * times, vehicle, cfg);
    return withTotal({
      method: trip.hire ? "hourly" : "long", zone: "outside", withDriver: true, distanceKm, days: days * times + more, hours: hours * times,
      ...(late && { lateDay: true }),
      ...(lateBack && { lateBack: true }),
      breakdown: { ...NO_COSTS, carBase: vehicle.basePrice * (days * times + more), serviceFee, fuelCost, profit: (fuelCost + serviceFee) * cfg.outOfTown.profitMargin },
    }, cfg);
  };
  if (trip.legs === 1) return price(Math.max(needed, trip.days), 1, trip.late);
  // There and back: the car waits (whole days), or, when it isn't the same day, makes two separate trips if that's cheaper.
  const waits = price(Math.max(1, needed, trip.days), 1, trip.late && trip.days <= 1, trip.lateBack);
  if (trip.days === 1) return waits;
  const twice = price(needed, 2, trip.late, trip.lateBack);
  return trip.days > 1 && waits.total < twice.total ? waits : { ...twice, twoRides: true };
}

/** The price of `trip` in `vehicleId`, at the rates in `cfg` (today's rates unless given). */
export function quote(trip: Trip, vehicleId: string, cfg: PricingConfig = DEFAULT_PRICING): Quote {
  const vehicle = getVehicle(vehicleId, cfg);

  switch (trip.kind) {
    /* 1. Airport: flat rate, driver included. */
    case "airport":
      return withTotal({
        method: "airport",
        zone: "kigali",
        withDriver: true,
        distanceKm: null,
        days: null,
        hours: null,
        breakdown: { ...NO_COSTS, fare: vehicle.airportRate * trip.legs },
      }, cfg);

    /* 2. City ride: Cab fare, or Private (fractional day, always with a driver). */
    case "cityRide": {
      const km = Math.max(0, trip.distanceKm);
      if (trip.mode === "cab" && vehicle.cab) {
        const f = cfg.cabFares[vehicle.cab];
        const perRide = f.base + Math.max(0, km - f.includedKm) * f.perKm;
        return withTotal({
          method: "cab",
          zone: "kigali",
          withDriver: true,
          distanceKm: km * trip.legs,
          days: null,
          hours: null,
          breakdown: { ...NO_COSTS, fare: perRide * trip.legs },
        }, cfg);
      }
      // Hours the ride needs at Kigali driving speeds (the 3-hour minimum applies).
      const hours = km / cfg.hourly.kmPerHour;
      return fractionalQuote("private", vehicle, hours, km, true, trip.legs, cfg);
    }

    /* 5. Out of town: the car's whole drive, from Kigali and back. */
    case "outOfTown":
      return outOfTownQuote(trip, vehicle, cfg);

    /* 3. Hourly hire: fractional day; fuel for cfg.hourly.kmPerHour km per billed hour. */
    case "hourly": {
      const withDriver = trip.withDriver || !vehicle.selfDrive;
      const km = billedHours(trip.hours, cfg) * cfg.hourly.kmPerHour;
      return fractionalQuote("hourly", vehicle, trip.hours, km, withDriver, 1, cfg, trip.late);
    }

    /* 4. Long trip: inter-city or full day. */
    case "long": {
      const withDriver = trip.withDriver || !vehicle.selfDrive;
      const days = Math.max(1, Math.ceil(trip.days));
      const outside = trip.zone === "outside";
      const km = Math.max(0, trip.distanceKm);

      const carDays = days + (trip.late ? 1 : 0);
      const carBase = vehicle.basePrice * carDays;
      // Self-drive only: with a driver, the driver's daily fee already pays for the car being out
      // of Kigali, so charging both would count the car twice, one way or round.
      const locationSurcharge = outside && !withDriver ? vehicle.outsideSurcharge : 0;
      const serviceFee = withDriver ? cfg.serviceFeePerDay[trip.zone] * days : 0;
      // One way with a driver: the driver brings the car back empty — the client pays that fuel too.
      const fuelKm = trip.oneWay && withDriver && outside ? km * 2 : km;
      const fuelCost = fuelCostFor(fuelKm, vehicle, cfg);
      const profit = (fuelCost + serviceFee) * (outside ? cfg.outOfTown.profitMargin : cfg.profitMargin);
      // One way, self-drive: no doubled fuel; a flat fee to collect the car instead.
      const recoveryFee = trip.oneWay && !withDriver ? cfg.vehicleRecoveryFee : 0;

      return withTotal({
        method: "long",
        zone: trip.zone,
        withDriver,
        distanceKm: km,
        days: carDays,
        hours: null,
        ...(trip.late && { lateDay: true }),
        breakdown: { ...NO_COSTS, carBase, locationSurcharge, serviceFee, fuelCost, profit, recoveryFee },
      }, cfg);
    }
  }
}

/* ─── Ready-made figures for display-only places ────────────────────── */

/** Price of a destination for one class. Default: one way, one day, with a driver. */
export function destinationPrice(
  destinationId: string,
  vehicleId: string,
  opts: LongTripOptions = {},
  cfg: PricingConfig = DEFAULT_PRICING,
): number | null {
  const trip = trips.destination(destinationId, opts);
  return trip ? quote(trip, vehicleId, cfg).total : null;
}

/** "From" prices for the landing-page cards (ids match Pricing.services in messages). */
export function landingCardPrice(cardId: string, cfg: PricingConfig = DEFAULT_PRICING): number | null {
  switch (cardId) {
    case "airport":
      return quote(trips.airport(), DEFAULT_VEHICLE, cfg).total;
    case "hourly":
      // Driver hire: the 3-hour minimum, with a driver.
      return quote(trips.hourly(cfg.hourly.minBilledHours), DEFAULT_VEHICLE, cfg).total;
    case "transfers":
      return Math.min(...TRANSFER_ROUTE_IDS.map((id) => destinationPrice(id, DEFAULT_VEHICLE, {}, cfg) ?? Infinity));
    case "tours":
      // Full-day explorer: a 4x4 (Executive SUV) with a driver, for a day in and around Kigali.
      return destinationPrice("kigali", "suv", {}, cfg);
    default:
      return null;
  }
}

/* ─── Which note goes under a price ─────────────────────────────────── */

/**
 * What the grand total covers, for the note shown under it
 * (messages: BookingForm.priceNotes.<kind>):
 *   fixedFare   airport transfers and cabs — driver and fuel included
 *   selfDrive   the vehicle and estimated fuel
 *   withDriver  Private rides and rentals with a driver — vehicle, fuel and service fee
 */
export type PriceNoteKind = "fixedFare" | "selfDrive" | "withDriver";

export function priceNoteKind(q: Pick<Quote, "method" | "withDriver">): PriceNoteKind {
  if (q.method === "airport" || q.method === "cab") return "fixedFare";
  return q.withDriver ? "withDriver" : "selfDrive";
}
