/**
 * A booking request from the public booking forms (components/booking-form.tsx),
 * for SURA Movana (/movana/book) and SURA Iwacu (/iwacu/reserve).
 *
 * Safe to import in the browser. The form builds a BookingRequest and POSTs it
 * to /api/bookings; the server prices it again with quoteRequest() (the total
 * the browser shows is never trusted) and turns it into an admin Booking with
 * toBookingInput(), which then goes through the same parseBooking() check as
 * a booking an admin types in.
 */
import {
  DEFAULT_PRICING,
  DEFAULT_VEHICLE,
  VEHICLES,
  getDestination,
  getVehicle,
  holidayPricing,
  inHoliday,
  isOffered,
  lateBy,
  clockHours,
  billedHours,
  cabReaches,
  hoursAway,
  REAL_KM_PER_HOUR,
  SELF_DRIVE_CAUTION_RWF,
  carDayState,
  isRented,
  quote,
  todayInRwanda,
  trips,
  withCarDays,
  type CityRideMode,
  type PriceNoteKind,
  type PricingConfig,
  type PricingMethod,
  type Quote,
  type Trip,
  type VehicleId,
} from "./pricing";
import { BOOKING_LIMITS, isBookingService, needsVehicle } from "./bookings";
import { inKigali, isAirport, mapLink, type Point, type Road } from "./road";
import { BUDGET_BANDS, type BookingService, type BudgetBand } from "./types";
import { totalGuests, tripSummaryLines, type TripSelection } from "./trips";

export type { BookingService };

/** A place the customer picked: its name, and where it is. */
export interface Place {
  name: string;
  coords: [number, number] | null;
}

/** When a service starts or a return ride picks up. */
export interface Schedule {
  date: string;
  time: string;
}

/**
 * Everything a booking request says, as plain data. Field names follow the
 * admin Booking type (lib/types.ts) where they overlap.
 */
export interface BookingRequest {
  service: BookingService;
  /** How the browser priced it. The server prices it again. */
  tripType: PricingMethod | null;
  vehicleId: string;
  withDriver: boolean;
  /** A to B only. */
  rideMode: CityRideMode | null;
  passengers: number;
  /** Transfers and trips only. */
  luggage: string | null;
  pickup: Place;
  stops: Place[];
  /** Airport / A to B drop-off, or where an hourly hire goes when it leaves Kigali. */
  dropoff: Place | null;
  /** Hourly hire: the car leaves Kigali (then dropoff says where to). */
  leavesKigali: boolean;
  /** Drop-off address, tour name, trip destination or experience, for people; "" for hourly hire. */
  destination: string;
  /** Trips: a destination id from lib/pricing.ts. */
  destinationId: string | null;
  /** Tours venue id, for tours booked from a tour page. */
  tourId: string | null;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD for multi-day services or a dated return, otherwise null. */
  endDate: string | null;
  /** HH:MM */
  time: string;
  days: number | null;
  hours: number | null;
  flightNumber: string | null;
  returnTrip: boolean;
  /** City transfers: when to pick the customer up again. */
  returnLeg: Schedule | null;
  clientName: string;
  clientPhone: string;
  hotel: string;
  notes: string;
  /** Corporate: the company, and roughly how many vehicles and trips. */
  company: string;
  vehicles: number | null;
  tripsCount: number | null;
  /** Packages: the experience's slug, the package id and how many guests. */
  experienceId: string | null;
  packageId: string | null;
  guests: number | null;
  /** Custom itineraries: what they'd like to do, and a budget band. */
  interests: string;
  budget: BudgetBand | null;
  /** Tailored trips: everything the customer chose. Checked on the server by readTripSelection(). */
  tripPlan: unknown;
  /** RWF, as shown in the browser; null until the form had enough to price, and for requests the team quotes. */
  grandTotal: number | null;
  priceNote: PriceNoteKind;
  /** The pricing revision the browser quoted with (0 = built-in rates). */
  pricingRevision: number | null;
}

/** What pricing needs from a request. The form builds this from its own state, too. */
export type PricingFields = Pick<
  BookingRequest,
  "service" | "rideMode" | "withDriver" | "hours" | "destinationId" | "days" | "returnTrip" | "pickup" | "stops" | "dropoff" |
  "leavesKigali" | "startDate" | "time" | "returnLeg"
> & {
  /** The measured road (lib/road.ts), or null while there isn't one. Never read from the browser. */
  road: Road | null;
};

/** Services priced on a real road between real places. */
export const usesRoad = (service: BookingService) => service === "airport" || service === "inter_city" || service === "hourly";

/** An hourly hire that needs its road: it leaves Kigali, or starts outside it. */
export const hireLeavesKigali = (f: Pick<PricingFields, "service" | "leavesKigali" | "pickup">, cfg: PricingConfig = DEFAULT_PRICING) =>
  f.service === "hourly" && (f.leavesKigali || (f.pickup.coords !== null && !inKigali(f.pickup.coords, cfg)));

/**
 * The places the car goes through, in order, or null until every one of them
 * is a real place (picked from the list, not just typed).
 */
export function roadPoints(f: Pick<PricingFields, "service" | "leavesKigali" | "pickup" | "stops" | "dropoff">, cfg: PricingConfig = DEFAULT_PRICING): Point[] | null {
  if (!usesRoad(f.service) || (f.service === "hourly" && !hireLeavesKigali(f, cfg))) return null;
  const places = [f.pickup, ...f.stops.filter((s) => s.name.trim() || s.coords), f.dropoff];
  const points = places.map((p) => p?.coords ?? null);
  return points.every((p): p is Point => p !== null) ? points : null;
}

/** Why there is no price yet. "team" reasons: the customer can send it and the team quotes. */
export type NoPrice = "places" | "airport" | "returnDate" | "road";

export function noPriceReason(f: PricingFields, cfg: PricingConfig = DEFAULT_PRICING): NoPrice | null {
  if (!usesRoad(f.service)) return null;
  if (f.service === "hourly" && !hireLeavesKigali(f, cfg)) return null;
  const points = roadPoints(f, cfg);
  if (!points) return "places";
  if (f.service === "airport" && !isAirport(points[0]) && !isAirport(points[points.length - 1])) return "airport";
  if (!f.road) return "road";
  if (f.returnTrip && !f.road.city && returnDays(f) === null) return "returnDate";
  return null;
}

/** Days from the ride out to the ride back, both counted (1 = the same day); null without two good dates. */
function returnDays(f: Pick<PricingFields, "startDate" | "returnLeg">): number | null {
  const days = (Date.parse(f.returnLeg?.date ?? "") - Date.parse(f.startDate)) / 86_400_000 + 1;
  return Number.isFinite(days) && days >= 1 ? Math.round(days) : null;
}

/** Rwanda's date and time now, "2026-12-26T15:03": it compares as text with another one. */
export const nowInRwanda = (now = Date.now()) => new Date(now + 2 * 3_600_000).toISOString().slice(0, 16);

/** Has this pickup already gone by? Without a time: only when the whole day has. */
export const isPast = ({ date, time }: Schedule, now = Date.now()): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) && (time ? `${date}T${time}` < nowInRwanda(now) : date < nowInRwanda(now).slice(0, 10));

/** Where the customer says the ride goes: it's asked first on Movana's form. */
export type RideArea = "kigali" | "country";

/** What the Movana home asks first (components/ride-picker.tsx). */
export type RideNeed = "airport" | "cab" | "private" | "hourly" | "self";

/** The classes on sale for it: no coach as a cab, and only cars the customer may drive for self-drive. */
const carsFor = (need: RideNeed, cfg: PricingConfig) =>
  VEHICLES.filter((v) => isOffered(v.id, cfg) && (need !== "cab" || v.cab !== null) && (need !== "self" || v.selfDrive));

export const mostPeople = (need: RideNeed, cfg: PricingConfig = DEFAULT_PRICING): number =>
  Math.max(1, ...carsFor(need, cfg).map((v) => v.maxPassengers));

/** The smallest car that seats everyone, and the cheapest of that size: where the booking form starts. */
export function smallestCarFor(need: RideNeed, people: number, cfg: PricingConfig = DEFAULT_PRICING): VehicleId {
  const [car] = carsFor(need, cfg)
    .filter((v) => v.maxPassengers >= people)
    .sort((a, b) => a.maxPassengers - b.maxPassengers || cfg.vehicleRates[a.id].basePrice - cfg.vehicleRates[b.id].basePrice);
  return car?.id ?? DEFAULT_VEHICLE;
}

/** Where the chosen places really are. null: not enough of them yet to tell. */
export function areaOf(f: Pick<PricingFields, "service" | "leavesKigali" | "pickup" | "stops" | "dropoff">, cfg: PricingConfig = DEFAULT_PRICING): RideArea | null {
  const local = f.service === "hourly" && !f.leavesKigali;
  const places = local ? [f.pickup] : [f.pickup, ...f.stops.filter((s) => s.name.trim() || s.coords), f.dropoff];
  if (places.some((p) => p?.coords && !inKigali(p.coords, cfg))) return "country";
  return places.every((p) => p?.coords) ? "kigali" : null;
}

/** The trip to price, or null when there isn't enough yet (e.g. no destination) or nothing to price by car. */
export function tripFor(f: PricingFields, cfg: PricingConfig = DEFAULT_PRICING): Trip | null {
  switch (f.service) {
    case "corporate":
    case "package":
    case "custom_itinerary":
    case "tailored_trip":
      return null;
    case "airport":
    case "inter_city": {
      // No price without real places and a measured road between them.
      if (!f.road || noPriceReason(f, cfg)) return null;
      const mode: CityRideMode = f.service === "airport" ? "private" : f.rideMode ?? "cab";
      if (!f.road.city) {
        return {
          kind: "outOfTown", mode, distanceKm: f.road.km, carKm: f.road.carKm, legs: f.returnTrip ? 2 : 1,
          days: f.returnTrip ? returnDays(f) ?? 1 : 0, minHours: 0, hire: false,
        };
      }
      return f.service === "airport"
        ? trips.airport({ returnTrip: f.returnTrip })
        : trips.cityRide(mode, f.road.km, { returnTrip: f.returnTrip });
    }
    case "city_tour":
      return trips.destination("kigali", { withDriver: f.withDriver, days: f.days ?? 1 });
    case "hourly":
      if (!hireLeavesKigali(f, cfg)) return f.hours ? trips.hourly(f.hours, { withDriver: f.withDriver }) : null;
      if (!f.road || noPriceReason(f, cfg)) return null;
      // Self-drive out of Kigali: whole days, there and back (the car comes back to Kigali).
      if (!f.withDriver) return { kind: "long", zone: "outside", distanceKm: f.road.carKm, days: f.days ?? 1, oneWay: false, withDriver: false };
      if (!f.hours) return null;
      return {
        kind: "outOfTown", mode: "private", distanceKm: f.road.km, carKm: f.road.carKm, legs: 1,
        days: 0, minHours: f.hours, hire: true,
      };
    case "trip":
      return f.destinationId
        ? trips.destination(f.destinationId, { withDriver: f.withDriver, returnTrip: f.returnTrip, days: f.days ?? 1 })
        : null;
  }
}

/** A rented car goes back that night, and a day nobody marked may need one. Our own, marked free, can stay out. Holidays only. */
const goesBack = (date: string, vehicleId: string, cfg: PricingConfig) =>
  inHoliday(date, cfg) && carDayState(vehicleId, date, cfg.carDays) !== "ours";

/** A ride out of Kigali that isn't a Cab and isn't already counted in whole days, with the real hours its car is on the road. */
function awayTrip(f: PricingFields, vehicleId: string, cfg: PricingConfig) {
  const trip = tripFor(f, cfg);
  if (trip?.kind !== "outOfTown") return null;
  if (trip.mode === "cab" && getVehicle(vehicleId).cab && cabReaches(trip.carKm, cfg)) return null;
  if (Math.max(hoursAway(trip.carKm, cfg), trip.minHours) > cfg.hourly.maxHoursPerDay) return null;
  return { ...trip, drive: trip.carKm / REAL_KM_PER_HOUR };
}

/** There and back on the same day: when the customer arrives, if the ride back is after that. */
function sameDayArrival(f: PricingFields, drive: number): number | null {
  const out = clockHours(f.time);
  const back = clockHours(f.returnLeg?.time);
  if (!f.returnTrip || returnDays(f) !== 1 || out === null || back === null) return null;
  return back >= out + drive / 2 ? out + drive / 2 : null;
}

/**
 * A trip or an hourly hire that starts too late for the car to be back by outOfTown.backByHour: the latest
 * start that avoids the second day of the car. null: it's in time, or has no time yet.
 * Only for departures in the holiday season: on normal days a price moves with the distance, the fuel
 * and the car, and nothing else (Lionel, 26 Dec 2026). Same day there and back: lateReturn() decides.
 */
export function lateDeparture(f: PricingFields, vehicleId: string, cfg: PricingConfig = DEFAULT_PRICING): { leaveBy: string | null } | null {
  if (!goesBack(startDay(f), vehicleId, cfg)) return null;
  if (f.service === "hourly" && !hireLeavesKigali(f, cfg)) return f.hours ? lateBy(f.time, billedHours(f.hours, cfg), cfg) : null;
  const planned = tripFor(f, cfg);
  // Kept for one whole day: a country trip there and back, or a self-drive car.
  if (planned?.kind === "long") {
    return planned.zone === "outside" && planned.days === 1 && !planned.oneWay && (planned.withDriver || f.service === "hourly")
      ? lateBy(f.time, planned.distanceKm / REAL_KM_PER_HOUR + cfg.outOfTown.extraHours, cfg) : null;
  }
  const trip = awayTrip(f, vehicleId, cfg);
  if (!trip || sameDayArrival(f, trip.drive) !== null) return null;
  return lateBy(f.time, Math.max(trip.drive + cfg.outOfTown.extraHours, trip.minHours), cfg);
}

/** The same for the ride back of a return trip: the latest hour to start back, or null when none works that day. */
export function lateReturn(f: PricingFields, vehicleId: string, cfg: PricingConfig = DEFAULT_PRICING): { leaveBy: string | null } | null {
  const trip = f.returnTrip ? awayTrip(f, vehicleId, cfg) : null;
  const days = returnDays(f);
  if (!trip || days === null || !goesBack(f.returnLeg!.date, vehicleId, cfg)) return null;
  const arrival = sameDayArrival(f, trip.drive);
  if (days === 1 && arrival === null) return null;
  return lateBy(f.returnLeg?.time, trip.drive / 2, cfg, arrival ?? 0);
}

/** Everyday classes only: someone who chose a van, a coach or a luxury car wants that one. */
const ELECTRIC_FOR: Partial<Record<VehicleId, VehicleId>> = { sedan: "electric_sedan", suv: "electric_suv", hybrid_suv: "electric_suv" };
const HYBRID_FOR: readonly VehicleId[] = ["sedan", "suv", "electric_sedan", "electric_suv"];
/** West of here (degrees east) the roads out of Kigali climb: Muhanga, Huye, Karongi, Rutsiro, Rubavu, Nyungwe. The east is flat. */
const HILLS_WEST_OF = 29.8;

/**
 * The car that suits this route better than the chosen one, or null. Closer routes
 * (outOfTown.electricMaxKm): electric. Further, into the hills: a hybrid SUV.
 * Only a suggestion, and only a class that is priced and seats everyone. An electric car
 * is never suggested when it costs more than the chosen one (Lionel, 26 Dec 2026).
 */
export function suggestedVehicle(f: PricingFields, vehicleId: string, passengers: number, cfg: PricingConfig = DEFAULT_PRICING): { id: VehicleId; why: "electric" | "hybrid" } | null {
  let km = 0;
  let places: Point[] = [];
  if (f.service === "trip") {
    const to = f.destinationId ? getDestination(f.destinationId) : undefined;
    if (!to || to.loop) return null;
    km = to.km;
    places = [to.coords];
  } else if (usesRoad(f.service)) {
    const points = roadPoints(f, cfg);
    if (points) {
      if (!f.road) return null;
      // Half of everything the car drives is how far away the trip takes it.
      km = f.road.city ? f.road.km : f.road.carKm / 2;
      places = points;
    } else if (f.service !== "hourly" || hireLeavesKigali(f, cfg)) return null;
  } else return null;

  const near = km <= cfg.outOfTown.electricMaxKm;
  const id = near ? ELECTRIC_FOR[vehicleId as VehicleId]
    : places.some(([, lon]) => lon < HILLS_WEST_OF) && HYBRID_FOR.includes(vehicleId as VehicleId) ? "hybrid_suv" : undefined;
  if (!id || !isOffered(id, cfg) || passengers > getVehicle(id).maxPassengers || isRented(id, travelDates(f), cfg)) return null;
  if (!near) return { id, why: "hybrid" };
  const [now, electric] = [vehicleId, id].map((v) => quoteRequest(f, v, cfg)?.total);
  return now !== undefined && electric !== undefined && electric <= now ? { id, why: "electric" } : null;
}

/** The price of a request at the rates in `cfg` (the active version on the website; today's built-in rates by default). */
export function quoteRequest(f: PricingFields, vehicleId: string, cfg: PricingConfig = DEFAULT_PRICING): Quote | null {
  const planned = tripFor(f, cfg);
  // A class without a price yet isn't for sale: never quote it as free.
  if (!planned || !isOffered(vehicleId, cfg)) return null;
  const late = lateDeparture(f, vehicleId, cfg) !== null;
  const lateBack = lateReturn(f, vehicleId, cfg) !== null;
  const trip = planned.kind === "outOfTown" ? { ...planned, late, lateBack } : planned.kind === "hourly" || planned.kind === "long" ? { ...planned, late } : planned;
  const dates = travelDates(f, late, lateBack);
  // Movana's rides only: Iwacu's tours and trips keep their own prices.
  const priced = (q: Quote, days: string[]) => (usesRoad(f.service) ? withCarDays(q, vehicleId, days, cfg) : q);
  if (trip.kind === "outOfTown" && trip.legs === 2 && trip.days > 1) {
    // The car may stay with the customer: then every day it's away counts, not only the two rides.
    const kept = trip.days + (lateBack ? 1 : 0);
    const all = daysFrom(dates[0], kept);
    const stays = quote(trip, vehicleId, holidayPricing(all, cfg));
    if (stays.days === kept && !stays.twoRides) return priced(stays, all);
  }
  return priced(quote(trip, vehicleId, holidayPricing(dates, cfg)), dates);
}

/**
 * The days the car is used: every day of a trip or tour, or the ride out and a dated ride back. Today until a date is picked.
 * `late`, `lateBack`: the day after a late departure, or a late ride back, counts too.
 */
function travelDates(f: Pick<PricingFields, "service" | "days" | "startDate" | "returnTrip" | "returnLeg">, late = false, lateBack = false): string[] {
  const start = startDay(f);
  if (f.service === "trip" || f.service === "city_tour") return daysFrom(start, (f.days ?? 1) + (late ? 1 : 0));
  const out = daysFrom(start, (f.service === "hourly" ? f.days ?? 1 : 1) + (late ? 1 : 0));
  const back = f.returnTrip && f.returnLeg && Number.isFinite(Date.parse(f.returnLeg.date)) ? daysFrom(f.returnLeg.date, lateBack ? 2 : 1) : [];
  return [...out, ...back.filter((d) => !out.includes(d))];
}

/** The day it starts; today until a date is picked. */
const startDay = (f: Pick<PricingFields, "startDate">) => (Number.isFinite(Date.parse(f.startDate)) ? f.startDate : todayInRwanda());

const daysFrom = (start: string, days: number) =>
  Array.from({ length: Math.min(Math.max(1, days), 366) }, (_, i) => new Date(Date.parse(start) + i * 86_400_000).toISOString().slice(0, 10));

/**
 * How a ride out of Kigali counts the car's days, to tell the customer in plain words. null: its price has no days in it
 * (Cab, airport, rides inside Kigali, and hire there that ends in time). Only explains the quote, never changes it.
 * afterMidnight: it ends the next day, and no day is added for that.
 */
export type CarDaysNote = { why: "part" | "one" | "far" | "late" | "stays" | "rides" | "kept"; count: number; hours: number; afterMidnight: boolean };

export function carDaysNote(f: PricingFields, q: Quote | null, cfg: PricingConfig = DEFAULT_PRICING): CarDaysNote | null {
  if (!q || q.days === null || !usesRoad(f.service)) return null;
  const count = Math.ceil(q.days - 1e-9);
  if (f.service === "hourly" && q.zone === "kigali") return q.lateDay ? { why: "late", count: 1, hours: Math.round(q.hours ?? 0), afterMidnight: false } : null;
  if (q.zone !== "outside" || !f.road) return null;
  const away = f.returnTrip ? returnDays(f) ?? 1 : 1;
  const extra = (q.lateDay ? 1 : 0) + (q.lateBack ? 1 : 0);
  const why =
    q.method === "long" && !q.withDriver ? (q.lateDay ? "late" : "kept") :
    q.twoRides ? "rides" : away > 1 ? "stays" :
    q.lateDay || q.lateBack ? "late" : count > 1 ? "far" : q.days < 1 - 1e-9 ? "part" : "one";
  // When the car is back in Kigali, in hours from midnight on the first day.
  const at = clockHours(f.returnTrip ? f.returnLeg?.time : f.time);
  const drive = f.road.carKm / REAL_KM_PER_HOUR;
  const end = at === null ? null : at + (f.returnTrip ? drive / 2 : Math.max(drive + cfg.outOfTown.extraHours, f.service === "hourly" ? f.hours ?? 0 : 0));
  return { why, count: why === "late" ? extra : count, hours: Math.round(q.hours ?? 0), afterMidnight: (why === "part" || why === "one") && end !== null && end > 24 };
}

/** Does this price include the holiday car price? (Flat fares have no car price in them.) */
export const hasHolidayPrice = (f: PricingFields, q: Quote | null, cfg: PricingConfig = DEFAULT_PRICING) =>
  q !== null && q.breakdown.carBase > 0 && travelDates(f, q.lateDay, q.lateBack).some((d) => inHoliday(d, cfg));

/* ─── checking what the browser sent ─────────────────────────────────── */

const MAX_TEXT = 300;

const str = (v: unknown, max = MAX_TEXT) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const int = (v: unknown, min: number, max: number) => {
  const n = num(v);
  return n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

function place(v: unknown): Place {
  const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const c = Array.isArray(r.coords) ? r.coords : null;
  const lat = num(c?.[0]);
  const lon = num(c?.[1]);
  const coords: [number, number] | null =
    lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
  return { name: str(r.name), coords };
}

/**
 * A request rebuilt from untrusted JSON: only known fields, of the right type.
 * Whether it makes a valid booking is decided later by parseBooking().
 */
export function readBookingRequest(body: unknown): BookingRequest | null {
  const r = (body && typeof body === "object" ? body : null) as Record<string, unknown> | null;
  if (!r || !isBookingService(r.service)) return null;
  const returnLeg = r.returnLeg && typeof r.returnLeg === "object" ? (r.returnLeg as Record<string, unknown>) : null;
  const priceNote = r.priceNote;
  return {
    service: r.service as BookingService,
    tripType: null,
    vehicleId: str(r.vehicleId, 40),
    withDriver: r.withDriver !== false,
    rideMode: r.rideMode === "cab" || r.rideMode === "private" ? r.rideMode : null,
    passengers: int(r.passengers, 1, BOOKING_LIMITS.maxPassengers) ?? 1,
    luggage: r.luggage ? str(r.luggage, 20) : null,
    pickup: place(r.pickup),
    stops: Array.isArray(r.stops) ? r.stops.slice(0, 10).map(place) : [],
    dropoff: r.dropoff ? place(r.dropoff) : null,
    leavesKigali: r.leavesKigali === true,
    destination: str(r.destination),
    destinationId: r.destinationId ? str(r.destinationId, 40) : null,
    tourId: r.tourId ? str(r.tourId, 40) : null,
    startDate: str(r.startDate, 10),
    endDate: r.endDate ? str(r.endDate, 10) : null,
    time: str(r.time, 5),
    days: int(r.days, 1, 60),
    hours: int(r.hours, 1, 24),
    flightNumber: r.flightNumber ? str(r.flightNumber, 20) : null,
    returnTrip: r.returnTrip === true,
    returnLeg: returnLeg ? { date: str(returnLeg.date, 10), time: str(returnLeg.time, 5) } : null,
    company: str(r.company, BOOKING_LIMITS.company),
    vehicles: int(r.vehicles, 1, BOOKING_LIMITS.maxCount),
    tripsCount: int(r.tripsCount, 1, BOOKING_LIMITS.maxCount),
    experienceId: r.experienceId ? str(r.experienceId, 120) : null,
    packageId: r.packageId ? str(r.packageId, 120) : null,
    guests: int(r.guests, 1, BOOKING_LIMITS.maxCount),
    interests: str(r.interests, BOOKING_LIMITS.interests),
    budget: BUDGET_BANDS.includes(r.budget as BudgetBand) ? (r.budget as BudgetBand) : null,
    tripPlan: r.tripPlan ?? null,
    clientName: str(r.clientName),
    clientPhone: str(r.clientPhone),
    hotel: str(r.hotel),
    notes: str(r.notes, BOOKING_LIMITS.notes),
    grandTotal: num(r.grandTotal),
    priceNote: priceNote === "fixedFare" || priceNote === "selfDrive" || priceNote === "withDriver" ? priceNote : "withDriver",
    pricingRevision: int(r.pricingRevision, 0, 1_000_000_000),
  };
}

/* ─── into an admin booking ──────────────────────────────────────────── */

// The first line of a website booking's notes. lib/admin-bookings.ts reads the
// first five back for bookings saved before the service was stored on its own.
const SERVICE_NAMES: Record<BookingService, string> = {
  airport: "Airport transfer",
  inter_city: "City ride (A to B)",
  city_tour: "City tour",
  hourly: "Hourly hire",
  trip: "Country trip",
  corporate: "Corporate request",
  package: "Experience package",
  custom_itinerary: "Custom itinerary",
  tailored_trip: "Tailored trip",
};

/** A package priced on the server (quotePackage in lib/cms/site-data.ts). */
export type PackagePrice = { experienceTitle: string; packageId: string; packageTitle: string; currency: "RWF" | "USD"; total: number };

/** For the team: the road, the map, and how the price was made. */
function roadLines(r: BookingRequest, q: Quote | null, road: Road | null, unseen: boolean, holiday: boolean): (string | null)[] {
  const n = (x: number) => Math.round(x).toLocaleString("en-US");
  const places = [r.pickup, ...r.stops, r.dropoff].flatMap((p) => (p?.coords ? [p.coords] : []));
  const away = road !== null && !road.city;
  const b = q?.breakdown;
  return [
    r.service === "hourly" ? (r.leavesKigali ? "Leaves Kigali: yes" : "Leaves Kigali: no") : null,
    road ? `Road: ${road.km.toFixed(1)} km, about ${Math.floor(road.minutes / 60)} h ${String(Math.round(road.minutes % 60)).padStart(2, "0")}` : null,
    away ? `Car drives: ${n(road.carKm)} km in all, from Kigali and back${r.returnTrip ? ", per trip" : ""}` : null,
    !q || !b ? "PRICE NOT SET: please confirm it with the customer." :
      unseen ? `PRICE NOT SHOWN to the customer: please confirm it. Worked out at ${n(q.total)} RWF.` : null,
    q && b && b.carBase > 0
      ? `Price: ${q.hours ? `${q.hours} h, ` : ""}car ${n(b.carBase)} + driver ${n(b.serviceFee)} + fuel ${n(b.fuelCost)} + margin ${n(b.profit)}`
      : null,
    q && q.days !== null && q.zone === "outside" && usesRoad(r.service) ? `Car days counted: ${q.days < 1 ? "part of one" : Math.ceil(q.days - 1e-9)}${q.twoRides ? " (two separate rides)" : ""}.` : null,
    q?.lateDay ? "Late departure: the car price above counts a second day of the car." : null,
    q?.lateBack ? "Late ride back: the car price above counts one more day of the car." : null,
    holiday ? "Holiday season: the car price above is the holiday one." : null,
    q?.noCarExtra ? `NONE OF OUR OWN CARS FREE that day: ${n(q.noCarExtra)} RWF was added, please find another one.` : null,
    away && getVehicle(r.vehicleId).fuel === "electric" ? "Electric car out of town: check range and charging." : null,
    places.length > 1 ? `Map: ${mapLink(places)}` : null,
  ];
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * The admin Booking for a request, priced by `q` (the server's own quote) for
 * car services, or by `pkg` for packages; corporate and custom itinerary
 * requests have no total yet. What has no field of its own (flight, luggage,
 * stops, hotel, the customer's notes) goes in the notes. A tailored trip is priced
 * by `plan`, the server's own quote of what the customer chose.
 */
export function toBookingInput(
  r: BookingRequest,
  q: Quote | null,
  pkg: PackagePrice | null = null,
  plan: { selection: TripSelection; total: number } | null = null,
  /** The measured road, and whether the customer was shown a price (if not, the team confirms it). */
  { road = null, unseen = false, holiday = false }: { road?: Road | null; unseen?: boolean; holiday?: boolean } = {},
) {
  const extras = [
    `Booked on the website · ${r.service === "hourly" && !r.withDriver ? "Self-drive car" : SERVICE_NAMES[r.service]}`,
    r.rideMode === "cab" ? `Ride type: Cab. Any car that seats ${r.passengers} may come, at the same price.` : r.rideMode ? "Ride type: Private" : null,
    r.hours ? `Hours: ${r.hours}` : null,
    r.days && r.days > 1 ? `Days: ${r.days}` : null,
    r.flightNumber ? `Flight: ${r.flightNumber}` : null,
    r.luggage ? `Luggage: ${r.luggage}` : null,
    r.stops.length ? `Stops: ${r.stops.map((s) => s.name).filter(Boolean).join(" → ")}` : null,
    r.returnLeg
      ? `Return: ${r.returnLeg.date || "?"} at ${r.returnLeg.time || "?"}`
      : r.returnTrip ? "Return: back to pickup" : null,
    r.hotel ? `Hotel: ${r.hotel}` : null,
    needsVehicle(r.service) && !r.withDriver && getVehicle(r.vehicleId).selfDrive
      ? `SELF-DRIVE: collect a refundable caution of ${SELF_DRIVE_CAUTION_RWF.toLocaleString("en-US")} RWF. It is not in the price.` : null,
    ...(usesRoad(r.service) ? roadLines(r, q, road, unseen, holiday) : []),
    // A package priced in another currency: the team converts it when they confirm.
    pkg && pkg.currency !== "RWF" ? `Price: ${pkg.total} ${pkg.currency} (${r.guests ?? 1} guests)` : null,
    ...(plan ? tripSummaryLines(plan.selection) : []),
    r.notes ? `\nCustomer notes:\n${r.notes}` : null,
  ].filter(Boolean);

  const destination =
    r.service === "city_tour" ? r.destination || "Kigali city tour" :
    r.service === "hourly" ? r.dropoff?.name ?? "" :
    r.service === "package" ? pkg?.experienceTitle ?? r.destination :
    r.service === "corporate" || r.service === "custom_itinerary" ? r.destination :
    r.destination;

  const details =
    r.service === "corporate" ? { company: r.company, vehicles: r.vehicles, trips: r.tripsCount } :
    r.service === "package" ? {
      experienceId: r.experienceId, experienceTitle: pkg?.experienceTitle, packageId: pkg?.packageId, packageTitle: pkg?.packageTitle,
      guests: r.guests ?? 1,
    } :
    r.service === "custom_itinerary" ? { interests: r.interests, budget: r.budget } :
    r.service === "city_tour" ? { tourId: r.tourId } :
    plan ? {
      tripId: plan.selection.tripId, tripPackage: plan.selection.pkg, tripVehicle: plan.selection.vehicle,
      guests: totalGuests(plan.selection.guests),
    } :
    {};

  return {
    // The brand isn't sent: parseBooking() works it out from the service.
    service: r.service,
    details,
    clientName: r.clientName,
    clientPhone: r.clientPhone,
    // Without a price yet, the kind of trip the customer asked for.
    tripType: q?.method ?? (
      r.service === "airport" ? "airport" as const :
      r.service === "hourly" ? "hourly" as const :
      r.service === "inter_city" ? r.rideMode ?? "cab" as const : null
    ),
    vehicleId: needsVehicle(r.service) && getVehicle(r.vehicleId).id === r.vehicleId ? r.vehicleId : "",
    withDriver: q?.withDriver ?? r.withDriver,
    pickup: clip(r.pickup.name, BOOKING_LIMITS.pickup),
    destination: clip(destination, BOOKING_LIMITS.destination),
    startDate: r.startDate,
    endDate: r.endDate,
    time: r.time,
    passengers: r.service === "package" ? Math.min(r.guests ?? 1, BOOKING_LIMITS.maxPassengers) : plan ? totalGuests(plan.selection.guests) : r.passengers,
    grandTotal: q ? (unseen ? null : q.total) : plan ? plan.total : pkg && pkg.currency === "RWF" ? pkg.total : null,
    status: "pending" as const,
    notes: clip(extras.join("\n"), BOOKING_LIMITS.notes),
  };
}
