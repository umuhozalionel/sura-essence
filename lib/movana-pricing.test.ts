import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { areaOf, carDaysNote, isPast, hasHolidayPrice, lateDeparture, lateReturn, mostPeople, noPriceReason, smallestCarFor, suggestedVehicle, quoteRequest, readBookingRequest, roadPoints, toBookingInput, type PricingFields } from "./booking-request";
import { parseBooking } from "./bookings";
import { checkConfig, withNewNumbers } from "./cms/pricing-config";
import { DEFAULT_PRICING, destinationPrice, getDestination, inHoliday, isOffered, quote, type PricingConfig } from "./pricing";
import list from "./rwanda-places.json";
import { arrangePlaces, plusCodePoints, searchPlaces, sharedName, type PhotonFeature, type FoundPlace } from "./places";
import { DEFAULT_TRIP_RATES, carPrice, noGuests, quoteTrip } from "./trips";
import { KIGALI, KIGALI_AIRPORT, buildRoad, inKigali, parseRoadKey, savedKm, wayBack, type Point } from "./road";

/* The prices Lionel approved on 26 December 2026, with 15 % on trips outside Kigali (sedan unless said), on ordinary days in November. */

const BATSINDA: Point = [-1.9105, 30.0815];
const MUHANGA: Point = [-2.085, 29.756];
const MUSANZE: Point = [-1.504, 29.636];
const RUBAVU: Point = [-1.694, 29.26];
const place = (coords: Point | null, name = "Somewhere") => ({ name, coords });

/** A ride with a measured road of `km` one way. */
function ride(km: number, patch: Partial<PricingFields> = {}, backKm: number | null = null): PricingFields {
  const far = km > 25;
  const from = patch.pickup?.coords ?? BATSINDA;
  const to = patch.dropoff?.coords ?? (far ? MUHANGA : KIGALI);
  return {
    service: "inter_city", rideMode: "private", withDriver: true, hours: null, destinationId: null, days: null, returnTrip: false,
    pickup: place(from), stops: [], dropoff: place(to), leavesKigali: false, startDate: "2026-11-26", time: "", returnLeg: null,
    road: buildRoad([from, to], km, backKm, 0, []), ...patch,
  };
}
const total = (f: PricingFields, v = "sedan", cfg?: PricingConfig) => quoteRequest(f, v, cfg)?.total ?? null;

describe("Movana home: the car a choice starts with", () => {
  it("is the smallest, cheapest class that seats everyone", () => {
    expect([1, 4, 5, 6, 7, 10].map((n) => smallestCarFor("cab", n))).toEqual(["sedan", "sedan", "suv", "suv", "van", "van"]);
    expect(smallestCarFor("private", 11)).toBe("bus");
    expect(smallestCarFor("self", 5)).toBe("suv");
  });
  it("no coach as a cab or without a driver", () => {
    expect((["airport", "cab", "private", "hourly", "self"] as const).map((n) => mostPeople(n))).toEqual([40, 10, 40, 40, 10]);
  });
});

describe("Movana: one way out of town", () => {
  it.each([
    [38.7, 75_000], [50.2, 94_900], [56.5, 99_200], [60.2, 101_700], [65, 104_900], [75, 123_900], [95, 149_600], [105, 156_300],
    [110, 159_700], [121.6, 179_700], [130, 185_400], [140, 192_200], [150, 198_900], [155, 202_300], [225, 249_600], [250, 364_000],
  ])("%d km, Private: %d RWF", (km, price) => expect(total(ride(km))).toBe(price));

  it.each([
    ["suv", 144_100, 254_900], ["premium_suv", 250_100, 424_500], ["luxury_suv", 312_900, 524_900], ["van", 170_300, 289_400],
    ["bus", 375_100, 624_500], ["electric_sedan", 98_500, 157_500], ["electric_suv", 129_700, 207_500],
  ])("%s to Muhanga and to Rutsiro", (v, muhanga, rutsiro) => {
    expect(total(ride(60.2), v)).toBe(muhanga);
    expect(total(ride(121.6), v)).toBe(rutsiro);
  });

  it("a cab goes up to 40 km, and becomes Private beyond", () => {
    expect(quoteRequest(ride(38.7, { rideMode: "cab" }), "sedan")).toMatchObject({ method: "cab", total: 55_400 });
    expect(quoteRequest(ride(40.1, { rideMode: "cab" }), "sedan")?.method).toBe("long");
  });

  it("counts the car from Kigali when the trip starts somewhere else", () => {
    // Musanze to Rubavu, 60 km: the car drives Kigali → Musanze → Rubavu → Kigali.
    const f = ride(60, { pickup: place(MUSANZE), dropoff: place(RUBAVU) }, 95 + 149);
    expect(f.road?.carKm).toBe(304);
    expect(total(f)!).toBeGreaterThan(195_000);
    expect(wayBack([MUSANZE, RUBAVU])).toEqual([RUBAVU, KIGALI, MUSANZE]);
    // Kayonza to Rubavu, as measured on 27 December 2026: allowed, "country", and dearer than Kigali to Rubavu (202,300).
    const k = ride(221.5, { pickup: place([-1.9, 30.5]), dropoff: place(RUBAVU) }, 221.5);
    expect(areaOf(k)).toBe("country");
    expect(noPriceReason(k)).toBe(null);
    expect(total(k)).toBe(247_200);
    // A short hop there isn't a city ride either.
    expect(ride(10, { pickup: place(MUSANZE), dropoff: place([-1.47, 29.6]) }, 190).road?.city).toBe(false);
  });
});

describe("Movana: in Kigali nothing changes", () => {
  it("cab and Private keep their formulas, on the real distance", () => {
    expect(total(ride(10, { rideMode: "cab" }))).toBe(13_000);
    expect(total(ride(10))).toBe(33_500);
    expect(total(ride(10, { rideMode: "cab", returnTrip: true }))).toBe(26_000);
  });

  it("hourly hire that stays in Kigali", () => {
    const hire = (hours: number) => total(ride(10, { service: "hourly", hours, dropoff: null, road: null }));
    expect([hire(3), hire(6), hire(8)]).toEqual([46_900, 93_700, 124_900]);
  });
});

describe("Movana: airport", () => {
  const at = place(KIGALI_AIRPORT);
  it("is flat in and around Kigali and follows the road beyond", () => {
    expect(total(ride(12, { service: "airport", pickup: at }))).toBe(25_000);
    expect(total(ride(105, { service: "airport", pickup: at }))).toBe(156_300);
    expect(total(ride(149, { service: "airport", pickup: at }))).toBeGreaterThan(198_000);
  });
  it("needs the airport at one end", () => {
    const f = ride(10, { service: "airport" });
    expect(noPriceReason(f)).toBe("airport");
    expect(total(f)).toBeNull();
  });
});

describe("Movana: returns out of town", () => {
  const back = (km: number, date: string) => total(ride(km, { returnTrip: true, returnLeg: { date, time: "17:00" } }));
  it("the same day is one full day", () => {
    expect(back(60.2, "2026-11-26")).toBe(138_200);
    expect(back(121.6, "2026-11-26")).toBe(179_700);
  });
  it("later is the cheaper of two trips and keeping the car", () => {
    expect(back(121.6, "2026-11-29")).toBe(359_400);
    expect(back(121.6, "2026-11-27")!).toBeLessThan(359_400);
  });
  it("has no price without a good return date", () => {
    expect(back(121.6, "")).toBeNull();
    expect(back(121.6, "2026-11-25")).toBeNull();
    expect(noPriceReason(ride(121.6, { returnTrip: true, returnLeg: null }))).toBe("returnDate");
  });
});

describe("Movana: driver hire that leaves Kigali", () => {
  const away = (patch: Partial<PricingFields> = {}) => ride(75, { service: "hourly", hours: 6, leavesKigali: true, ...patch });
  it("follows the out-of-town rule", () => expect(total(away())).toBe(123_900));
  it("bills at least the hours booked", () => expect(total(away({ hours: 8 }))!).toBeGreaterThan(123_900));
  it("self-drive has a price of its own, by the day", () => {
    expect(noPriceReason(away({ withDriver: false }))).toBeNull();
    expect(quoteRequest(away({ withDriver: false }), "sedan")).toMatchObject({ method: "long", days: 1, withDriver: false });
  });
  it("a pickup outside Kigali counts as leaving, whatever was answered", () => {
    expect(noPriceReason(away({ leavesKigali: false, pickup: place(MUSANZE), dropoff: null }))).toBe("places");
  });
});

describe("no tap, no price", () => {
  it("a typed name isn't a place, at either end or at a stop", () => {
    for (const patch of [{ pickup: place(null) }, { dropoff: place(null) }, { dropoff: null }, { stops: [place(null)] }]) {
      const f = ride(60, patch);
      expect(roadPoints(f)).toBeNull();
      expect(noPriceReason(f)).toBe("places");
      expect(total(f)).toBeNull();
    }
    expect(roadPoints(ride(60, { stops: [place(null, "")] }))).toHaveLength(2); // an empty stop is no stop
  });
  it("no measured road, no price", () => {
    expect(noPriceReason(ride(60, { road: null }))).toBe("road");
    expect(total(ride(60, { road: null }))).toBeNull();
  });
});

describe("Popular routes show the booking form's price", () => {
  it("one way with a driver", () => {
    expect(destinationPrice("rubavu", "sedan")).toBe(202_300);
    expect(savedKm([BATSINDA, RUBAVU])).toBe(155);
    expect(savedKm([RUBAVU, BATSINDA])).toBe(155);
    for (const [id, km] of [["musanze", 95], ["huye", 130], ["rusizi", 250]] as const) expect(destinationPrice(id, "sedan")).toBe(total(ride(km)));
  });
  it("saved distances are only for rides between Kigali and that place", () => {
    expect(savedKm([MUSANZE, RUBAVU])).toBeNull();
    expect(savedKm([BATSINDA, MUHANGA])).toBeNull();
    expect(savedKm([KIGALI_AIRPORT, MUSANZE])).toBeNull(); // the airport is further out
  });
});

describe("Iwacu trips and Kigali tours keep their prices", () => {
  it("the out-of-town margin is Movana's: Iwacu trips and Kigali rides don't follow it", () => {
    const other = structuredClone(DEFAULT_PRICING) as PricingConfig;
    other.outOfTown.profitMargin = 0.5;
    for (const id of ["akagera", "nyungwe", "volcanoes", "bigogwe"] as const) expect(carPrice("sedan", DEFAULT_TRIP_RATES, other, id)).toBe(carPrice("sedan", DEFAULT_TRIP_RATES, DEFAULT_PRICING, id));
    expect(total(ride(10), "sedan", other)).toBe(33_500);
    expect(total(ride(121.6), "sedan", other)!).toBeGreaterThan(179_700);
  });
  it("the day-trip formula", () => {
    expect(quote({ kind: "long", zone: "outside", distanceKm: 220, days: 1, oneWay: false, withDriver: true }, "sedan").total).toBe(171_900);
    expect(destinationPrice("kigali", "suv")).toBe(quote({ kind: "long", zone: "kigali", distanceKm: 50, days: 1, oneWay: false, withDriver: true }, "suv").total);
  });
});

describe("what the server keeps", () => {
  const body = (patch: object = {}) => ({
    service: "inter_city", vehicleId: "sedan", rideMode: "private", withDriver: true, pickup: place(BATSINDA, "Batsinda, Gasabo District"),
    dropoff: place(MUHANGA, "Mushubati, Muhanga District"), destination: "Mushubati, Muhanga District", startDate: "2026-11-26", time: "13:00",
    clientName: "Test", clientPhone: "+250 700 000 000", grandTotal: 101_700, ...patch,
  });
  const road = buildRoad([BATSINDA, MUHANGA], 60.2, null, 0, []);

  it("ignores a road sent by the browser", () => {
    const r = readBookingRequest(body({ road: { km: 1, carKm: 2, city: true } }))!;
    expect(r).not.toHaveProperty("road");
    expect(quoteRequest({ ...r, road: null }, "sedan")).toBeNull();
  });

  it("tells the team the district, the distance, the map and how the price was made", () => {
    const r = readBookingRequest(body())!;
    const saved = parseBooking(toBookingInput(r, quoteRequest({ ...r, road }, "sedan"), null, null, { road }));
    if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
    expect(saved.value.grandTotal).toBe(101_700);
    expect(saved.value.destination).toBe("Mushubati, Muhanga District");
    expect(saved.value.notes).toContain("Road: 60.2 km");
    expect(saved.value.notes).toContain("https://www.google.com/maps/dir/");
    expect(saved.value.notes).toMatch(/Price: 5 h, car [\d,]+ \+ driver/);
  });

  it("saves a ride without a price for the team to confirm, but not an admin's blank total", () => {
    const r = readBookingRequest(body({ dropoff: place(null, "Mushubati"), grandTotal: null }))!;
    const input = toBookingInput(r, null, null, null, { unseen: true });
    expect(parseBooking(input)).toMatchObject({ ok: true, value: { grandTotal: null, tripType: "private", vehicleId: "sedan" } });
    expect(input.notes).toContain("PRICE NOT SET");
    expect(parseBooking({ ...input, grandTotal: "" })).toMatchObject({ ok: false, errors: { grandTotal: "required" } });
  });

  it("never saves a total the customer wasn't shown", () => {
    const r = readBookingRequest(body({ grandTotal: null }))!;
    const input = toBookingInput(r, quoteRequest({ ...r, road }, "sedan"), null, null, { road, unseen: true });
    expect(input.grandTotal).toBeNull();
    expect(input.notes).toContain("Worked out at 101,700 RWF");
  });
});

describe("late departures on long trips, in the holiday season", () => {
  const at = (time: string, patch: Partial<PricingFields> = {}) => ride(121.6, { time, startDate: "2026-12-26", ...patch });
  // No car of our own is free on these days, so it's a rented one. The extra is 0 here, to see only the second day.
  const rented = (over: Partial<PricingConfig> = {}) => ({
    ...DEFAULT_PRICING, ...over,
    carDays: { extra: 0, taken: Object.fromEntries(["2026-11-26", "2026-12-04", "2026-12-26", "2027-01-05", "2027-01-06"].map((d) => [d, ["sedan"]])) },
  }) as PricingConfig;
  const total = (f: PricingFields, v = "sedan", cfg = rented()) => quoteRequest(f, v, cfg)?.total ?? null;
  const lateFor = (f: PricingFields) => lateDeparture(f, "sedan", rented());

  it("marked as ours and free, the car can stay out: no second day, at any hour", () => {
    const ours = { ...DEFAULT_PRICING, carDays: { extra: 15_000, taken: {}, ours: { "2026-12-26": ["sedan"] } } } as PricingConfig;
    for (const time of ["", "07:00", "16:00", "23:30"]) expect(quoteRequest(at(time), "sedan", ours)).toEqual(quoteRequest(at(""), "sedan"));
  });
  it("a day nobody marked follows the same hours as a rented one, without the extra", () => {
    for (const cfg of [DEFAULT_PRICING, { ...DEFAULT_PRICING, carDays: { extra: 15_000, taken: {}, ours: {} } }]) {
      expect([total(at("14:30"), "sedan", cfg), total(at("15:00"), "sedan", cfg)]).toEqual([219_700, 299_700]);
      expect(quoteRequest(at("16:00"), "sedan", cfg)?.noCarExtra).toBeUndefined();
    }
  });
  it("a rented one also pays its extra", () => {
    const cfg = { ...rented(), carDays: { ...rented().carDays!, extra: 15_000 } };
    expect(total(at("16:00"), "sedan", cfg)).toBe(299_700 + 15_000);
  });

  it("a 16:00 departure to Rutsiro pays a second day of the car, a 07:00 one doesn't", () => {
    expect([total(at("")), total(at("07:00")), total(at("14:30"))]).toEqual([219_700, 219_700, 219_700]);
    expect(quoteRequest(at("16:00"), "sedan", rented())).toMatchObject({ total: 299_700, lateDay: true });
    expect(lateFor(at("16:00"))).toEqual({ leaveBy: "14:30" });
    expect(total(at("15:30"), "sedan", rented({ outOfTown: { ...DEFAULT_PRICING.outOfTown, backByHour: 24 } }))).toBe(219_700);
  });

  it("on normal days the hour never changes a price", () => {
    for (const startDate of ["2026-11-26", "2026-12-04", "2027-01-06"]) {
      for (const time of ["", "07:00", "13:00", "20:00", "23:30"]) {
        expect(lateFor(at(time, { startDate }))).toBeNull();
        expect(total(at(time, { startDate }))).toBe(total(at("", { startDate })));
      }
    }
    // Nor when the season is switched off in Admin.
    const off = rented({ holiday: { ...DEFAULT_PRICING.holiday, on: 0 } });
    expect(total(at("23:00"), "sedan", off)).toBe(179_700);
  });

  it("the suggested departure never pays it", () => {
    for (const km of [27, 60.2, 95, 121.6, 155, 200, 225]) {
      const late = lateFor(ride(km, { time: "23:00", startDate: "2026-12-26" }))!;
      expect(total(ride(km, { time: late.leaveBy!, startDate: "2026-12-26" }))).toBe(total(ride(km, { startDate: "2026-12-26" })));
    }
  });

  it("shorter trips too: Muhanga and Musanze", () => {
    for (const km of [60.2, 95]) {
      const f = ride(km, { startDate: "2026-12-26" });
      expect(total({ ...f, time: "22:00" })! - total({ ...f, time: "08:00" })!).toBe(80_000);
      expect(total({ ...f, startDate: "2026-11-26", time: "22:00" })).toBe(total({ ...f, startDate: "2026-11-26", time: "08:00" }));
    }
  });

  it("driver hire inside Kigali: only when it ends after 23:00", () => {
    const hire = (time: string, patch: Partial<PricingFields> = {}) =>
      total(ride(10, { service: "hourly", hours: 5, dropoff: null, road: null, time, startDate: "2026-12-26", ...patch }))!;
    expect(hire("18:00")).toBe(hire("08:00"));
    expect(hire("18:30") - hire("18:00")).toBe(80_000);
    expect(hire("20:00", { startDate: "2026-11-26" })).toBe(hire("08:00", { startDate: "2026-11-26" }));
    const f = ride(10, { service: "hourly", hours: 5, dropoff: null, road: null, time: "18:30", startDate: "2026-12-26" });
    expect(lateFor(f)).toEqual({ leaveBy: "18:00" });
    expect(carDaysNote(f, quoteRequest(f, "sedan", rented()), rented())).toMatchObject({ why: "late", count: 1 });
  });

  it("late rides back: the same day, another day, and not when our own car is free that day", () => {
    const back = (date: string, time: string) => at("08:00", { returnTrip: true, returnLeg: { date, time } });
    for (const date of ["2026-12-26", "2026-12-27", "2027-01-02"]) {
      const f = back(date, "21:00");
      expect(total(f)! - total(back(date, "17:00"))!, date).toBe(80_000);
      expect(quoteRequest(f, "sedan", rented())?.lateBack).toBe(true);
      expect(lateReturn(f, "sedan", rented())).toEqual({ leaveBy: "19:30" });
      expect(total(back(date, "19:30"))).toBe(total(back(date, "17:00")));
      const ours = { ...DEFAULT_PRICING, carDays: { extra: 15_000, taken: {}, ours: { [date]: ["sedan"] } } } as PricingConfig;
      expect(lateReturn(f, "sedan", ours)).toBeNull();
    }
    expect(lateReturn(at("08:00", { startDate: "2026-11-26", returnTrip: true, returnLeg: { date: "2026-11-27", time: "22:00" } }), "sedan", rented())).toBeNull();
  });

  it("not a ride inside Kigali, a cab, or a trip already counted in whole days", () => {
    for (const f of [ride(10), ride(30, { rideMode: "cab" }), ride(250)]) expect(total({ ...f, startDate: "2026-12-26", time: "23:00" })).toBe(total({ ...f, startDate: "2026-12-26" }));
  });

  it("in the holidays each day has its own price", () => {
    expect(total(at("07:00", { startDate: "2026-12-26" }))).toBe(219_700);
    expect(total(at("16:00", { startDate: "2026-12-26" }))).toBe(299_700);
    expect(total(at("16:00", { startDate: "2027-01-05" }))).toBe(259_700);
  });

  it("returns: the same day counts it, a car that stays longer already does", () => {
    const back = (time: string, date: string) => total(at(time, { returnTrip: true, returnLeg: { date, time: "17:00" } }))!;
    expect(back("16:00", "2026-12-26") - back("07:00", "2026-12-26")).toBe(80_000);
    expect(back("16:00", "2026-12-27")).toBe(back("07:00", "2026-12-27"));
  });

  it("country trips and hires that leave Kigali follow it too", () => {
    const trip = (time: string, returnTrip: boolean) => total(ride(10, { service: "trip", destinationId: "rubavu", days: 1, returnTrip, road: null, time, startDate: "2026-12-26" }))!;
    for (const r of [true, false]) expect(trip("17:00", r) - trip("07:00", r)).toBe(80_000);
    const hire = (time: string) => total(ride(60.2, { service: "hourly", hours: 10, leavesKigali: true, time, startDate: "2026-12-26" }))!;
    expect(hire("14:00") - hire("13:00")).toBe(80_000);
  });

  it("the team sees it", () => {
    const r = readBookingRequest({ service: "inter_city", vehicleId: "sedan", rideMode: "private", pickup: place(BATSINDA), dropoff: place(MUHANGA), startDate: "2026-12-26", time: "16:00" })!;
    const road = ride(121.6).road;
    expect(toBookingInput(r, quoteRequest({ ...r, road }, "sedan", rented()), null, null, { road }).notes).toContain("second day of the car");
  });
});

describe("self-drive: its own request, everywhere", () => {
  const self = (km: number, patch: Partial<PricingFields> = {}) =>
    ride(km, { service: "hourly", withDriver: false, leavesKigali: true, hours: null, days: 1, time: "08:00", startDate: "2026-11-26", ...patch });

  it("in Kigali by the hour, without the driver", () => {
    const f = ride(10, { service: "hourly", withDriver: false, hours: 5, dropoff: null, road: null });
    expect(quoteRequest(f, "sedan")).toMatchObject({ method: "hourly", withDriver: false, breakdown: { serviceFee: 0 } });
  });

  it("out of Kigali by the day: the car, the outside fee as it is, and the fuel", () => {
    const one = quoteRequest(self(121.6), "sedan")!;
    expect(one).toMatchObject({ withDriver: false, days: 1, breakdown: { carBase: 40_000, locationSurcharge: 10_000, serviceFee: 0, recoveryFee: 0 } });
    expect(quoteRequest(self(121.6, { days: 3 }), "sedan")!.total - one.total).toBe(80_000);
    expect(quoteRequest(self(121.6, { startDate: "2026-12-26" }), "sedan")!.total - one.total).toBe(40_000);
    // The last day after the season has the normal price.
    expect(quoteRequest(self(121.6, { startDate: "2026-12-26", time: "20:00" }), "sedan")).toMatchObject({ lateDay: true, days: 2 });
  });

  it("the caution is told to the team, and never part of the price", () => {
    const r = readBookingRequest({
      service: "hourly", vehicleId: "sedan", withDriver: false, leavesKigali: true, days: 2, pickup: place(BATSINDA), dropoff: place(MUHANGA),
      destination: "Muhanga", startDate: "2026-11-26", time: "08:00", clientName: "Test", clientPhone: "+250 700 000 000", grandTotal: 1,
    })!;
    const road = ride(60.2).road;
    const q = quoteRequest({ ...r, road }, "sedan")!;
    const saved = parseBooking(toBookingInput(r, q, null, null, { road }));
    if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
    expect(saved.value).toMatchObject({ grandTotal: q.total, withDriver: false, tripType: "long", service: "hourly" });
    expect(saved.value.notes).toContain("caution of 100,000 RWF");
    expect(saved.value.notes).toContain("Self-drive car");
  });
});

describe("holiday season, 5 December to 5 January every year", () => {
  const on = (startDate: string, patch: Partial<PricingFields> = {}) => ride(121.6, { startDate, ...patch });
  const with_ = (patch: Partial<PricingConfig["holiday"]>): PricingConfig => ({ ...DEFAULT_PRICING, holiday: { ...DEFAULT_PRICING.holiday, ...patch } });

  it.each([
    ["2026-12-04", false], ["2026-12-05", true], ["2026-12-31", true], ["2027-01-01", true], ["2027-01-05", true], ["2027-01-06", false],
    ["2027-12-05", true], ["2030-01-05", true], ["2027-07-01", false],
  ])("%s: %s", (date, holiday) => {
    expect(inHoliday(date)).toBe(holiday);
    expect(total(on(date))).toBe(holiday ? 219_700 : 179_700); // 40,000 more: one more day of the sedan
    expect(hasHolidayPrice(on(date), quoteRequest(on(date), "sedan"))).toBe(holiday);
  });

  it("changes only the car, not the driver, the fuel or the margin", () => {
    const { carBase: normal, ...rest } = quoteRequest(on("2026-11-26"), "sedan")!.breakdown;
    const { carBase, ...same } = quoteRequest(on("2026-12-26"), "sedan")!.breakdown;
    expect(carBase).toBe(normal * 2);
    expect(same).toEqual(rest);
  });

  it("leaves cabs and airport transfers alone", () => {
    const cab = ride(10, { rideMode: "cab", startDate: "2026-12-26" });
    expect(total(cab)).toBe(13_000);
    expect(hasHolidayPrice(cab, quoteRequest(cab, "sedan"))).toBe(false);
    expect(total(ride(10, { service: "airport", pickup: place(KIGALI_AIRPORT), startDate: "2026-12-26" }))).toBe(25_000);
  });

  it("covers driver hire in Kigali", () => {
    const hire = (startDate: string) => total(ride(10, { service: "hourly", hours: 8, dropoff: null, road: null, startDate }));
    expect([hire("2026-11-26"), hire("2026-12-26")]).toEqual([124_900, 164_900]);
  });

  it("counts only the days that fall in the season", () => {
    const back = (startDate: string, date: string) => total(on(startDate, { returnTrip: true, returnLeg: { date, time: "17:00" } }));
    expect(back("2027-01-04", "2027-01-20")).toBe(359_400 + 40_000); // out in the season, back after it
    const tour = (startDate: string) => quoteRequest(ride(10, { service: "city_tour", days: 3, road: null, startDate }), "sedan")!.breakdown.carBase;
    expect([tour("2026-11-26"), tour("2027-01-04"), tour("2026-12-26")].map(Math.round)).toEqual([120_000, 200_000, 240_000]);
  });

  it("applies to the car on Iwacu trips, by the trip's date", () => {
    const trip = (date: string, vehicle: "comfort" | "safari") =>
      quoteTrip({
        tripId: "akagera", pkg: "basic", vehicle, guests: { ...noGuests(), international: { adults: 2, children: 0 } }, lunch: "buffet", lunchBudget: 0,
        breakfast: false, dinner: false, activities: [], extraStops: "", stay: false, date,
      }, DEFAULT_TRIP_RATES);
    expect(trip("2026-12-26", "comfort").car - trip("2026-11-26", "comfort").car).toBe(80_000);
    expect(trip("2026-12-26", "comfort").total - trip("2026-11-26", "comfort").total).toBe(80_000);
    expect(trip("2026-12-26", "safari").total).toBe(trip("2026-11-26", "safari").total); // its own USD price
  });

  it("follows Admin: switched off, other dates, another multiplier", () => {
    const d = on("2026-12-26");
    expect(total(d, "sedan", with_({ on: 0 }))).toBe(179_700);
    expect(total(d, "sedan", with_({ carTimes: 2.5 }))).toBe(239_700);
    expect(total(d, "sedan", with_({ fromMonth: 6, fromDay: 1, toMonth: 8, toDay: 31 }))).toBe(179_700);
    expect(total(on("2026-07-10"), "sedan", with_({ fromMonth: 6, fromDay: 1, toMonth: 8, toDay: 31 }))).toBe(219_700);
  });
});

describe("the car suggested for a route", () => {
  const priced = structuredClone(DEFAULT_PRICING) as PricingConfig;
  priced.vehicleRates.hybrid_suv = { basePrice: 90_000, airportRate: 40_000, outsideSurcharge: 0 };
  // Electric cars at the price of the others, to see the routes: a dearer one is never suggested.
  priced.vehicleRates.electric_sedan = { ...priced.vehicleRates.sedan };
  priced.vehicleRates.electric_suv = { ...priced.vehicleRates.suv };
  const to = (id: string, km = getDestination(id)!.km) => ride(km, { dropoff: place(getDestination(id)!.coords) });
  const pick = (f: PricingFields, v = "sedan", people = 2, cfg = priced) => suggestedVehicle(f, v, people, cfg)?.id ?? null;

  it("electric for Kigali, the airport, Muhanga, Musanze and Kayonza", () => {
    for (const f of [ride(10), ride(12, { service: "airport", pickup: place(KIGALI_AIRPORT) }), ride(60.2), to("musanze"), to("kayonza")]) {
      expect(pick(f)).toBe("electric_sedan");
      expect(pick(f, "suv")).toBe("electric_suv");
    }
    expect(pick(ride(10, { service: "hourly", hours: 4, dropoff: null, road: null }))).toBe("electric_sedan");
  });

  it("never an electric car that costs more than the chosen one", () => {
    for (const f of [ride(8), ride(8, { rideMode: "cab" }), ride(30), ride(60.2), ride(95), to("musanze"), ride(95, { startDate: "2026-12-26" })]) {
      for (const [v, electric] of [["sedan", "electric_sedan"], ["suv", "electric_suv"]] as const) {
        const dearer = total(f, electric)! > total(f, v)!;
        expect(pick(f, v, 2, DEFAULT_PRICING)).toBe(dearer ? null : electric);
      }
    }
    for (const f of [ride(8), ride(8, { rideMode: "cab" })]) expect(pick(f, "sedan", 2, DEFAULT_PRICING)).toBeNull();
    // On a day when a sedan costs much more, the electric car is the cheaper one.
    const f = ride(8, { startDate: "2026-11-26" });
    expect(pick(f, "sedan", 2, { ...DEFAULT_PRICING, carDays: { extra: 60_000, taken: { "2026-11-26": ["sedan"] } } })).toBe("electric_sedan");
  });

  it("a hybrid SUV for Rutsiro, Rubavu, Nyungwe, Karongi and Huye", () => {
    for (const f of [ride(121.6, { dropoff: place([-1.94, 29.42]) }), to("rubavu"), to("nyungwe"), to("karongi"), to("huye")]) {
      for (const v of ["sedan", "suv", "electric_suv"]) expect(pick(f, v)).toBe("hybrid_suv");
    }
    expect(pick(ride(10, { service: "trip", destinationId: "nyungwe", days: 2, road: null }))).toBe("hybrid_suv");
  });

  it("nothing for far flat roads, a car that already fits, bigger groups, other classes, or before the road is known", () => {
    expect(pick(to("akagera"))).toBeNull();
    expect(pick(ride(60.2), "electric_sedan")).toBeNull();
    expect(pick(to("rubavu"), "hybrid_suv")).toBeNull();
    expect(pick(ride(60.2), "suv", 6)).toBeNull();
    for (const v of ["van", "bus", "premium_suv", "luxury_suv"]) expect(pick(to("rubavu"), v)).toBeNull();
    expect(pick(ride(60.2, { road: null }))).toBeNull();
  });

  it("the hybrid is neither suggested, offered nor sold until it has both prices", () => {
    expect(isOffered("hybrid_suv")).toBe(false);
    expect(pick(to("rubavu"), "sedan", 2, DEFAULT_PRICING)).toBeNull();
    expect(total(to("rubavu"), "hybrid_suv")).toBeNull();
    const half = structuredClone(priced);
    half.vehicleRates.hybrid_suv.airportRate = 0;
    expect(isOffered("hybrid_suv", half)).toBe(false);
    expect(total(to("rubavu"), "hybrid_suv", priced)!).toBeGreaterThan(200_000);
  });
});

describe("the new numbers", () => {
  it("are filled in on a live config saved before they existed", () => {
    const old = structuredClone(DEFAULT_PRICING) as Partial<PricingConfig>;
    delete old.outOfTown;
    delete old.holiday;
    old.vehicleRates = Object.fromEntries(Object.entries(DEFAULT_PRICING.vehicleRates).filter(([id]) => id !== "hybrid_suv")) as PricingConfig["vehicleRates"];
    old.kmPerLitre = { sedan: 10, van: 10, suv: 7, bus: 7 } as PricingConfig["kmPerLitre"];
    expect(withNewNumbers(old as PricingConfig)).toEqual(DEFAULT_PRICING);
    expect(withNewNumbers({ ...old, outOfTown: { cityKm: 30 } } as unknown as PricingConfig).outOfTown).toEqual({ ...DEFAULT_PRICING.outOfTown, cityKm: 30 });
  });
  it("change the price, and can't contradict each other", () => {
    const cfg = structuredClone(DEFAULT_PRICING) as PricingConfig;
    cfg.outOfTown.extraHours = 3;
    expect(total(ride(50.2), "sedan", cfg)!).toBeGreaterThan(94_900);
    cfg.outOfTown.taxiMaxKm = 10;
    expect(checkConfig(cfg)?.reason).toBe("belowCity");
  });
});

describe("places", () => {
  it("reads Google plus codes, short and full", () => {
    // X9PX+VX7 repeats every degree: one of its places is in the west, by Mushubati.
    const near = plusCodePoints("X9PX+VX7");
    expect(near.length).toBeGreaterThan(1);
    expect(near.some(([a, b]) => Math.abs(a + 2.01281) < 0.001 && Math.abs(b - 29.39994) < 0.001)).toBe(true);
    const full = plusCodePoints("6GCG23WV+QC");
    expect(full).toHaveLength(1);
    expect(inKigali(full[0])).toBe(true);
    expect(plusCodePoints("Mushubati")).toEqual([]);
  });
  it("asks which one when two districts share a name", () => {
    const p = (district: string): FoundPlace => ({ name: "Mushubati", district, near: "Muhanga", kind: "town", coords: MUHANGA });
    expect(sharedName([p("Muhanga"), p("Rutsiro")])).toBe("Mushubati");
    expect(sharedName([p("Rutsiro"), p("Rutsiro")])).toBeNull();
    // Kabarore was typed: two places called Kabare further down are not the question.
    expect(sharedName([{ ...p("Gatsibo"), name: "Kabarore" }, p("Kayonza"), p("Rubavu")])).toBeNull();
  });
  describe("places that share a name", () => {
    const f = (name: string, osm: string, county: string | undefined, city: string | undefined, lat: number, lon: number, countrycode = "RW"): PhotonFeature => {
      const [osm_key, osm_value] = osm.split("/");
      return { properties: { name, osm_key, osm_value, county, city, countrycode }, geometry: { coordinates: [lon, lat] } };
    };
    const names = (q: string, list: PhotonFeature[]) => arrangePlaces(q, list).map((p) => [p.name, p.sector, p.district ?? `near ${p.near}`].filter(Boolean).join(", "));
    const hill = f("Mushubati", "natural/peak", "Muhanga District", "Nyamabuye", -2.096, 29.709);
    const sector = f("Mushubati", "boundary/administrative", "Rutsiro District", undefined, -1.995, 29.413);

    it("offers the area the map only knows as a hill, never a stream", () => {
      const list = arrangePlaces("Mushubati", [sector, hill, f("Mushubati", "waterway/stream", "Huye District", "Ngoma", -2.6, 29.7)]);
      expect(list.map((p) => p.district)).toEqual(["Rutsiro", "Muhanga"]);
      expect(sharedName(list)).toBe("Mushubati");
    });
    it("leaves the hill out when the district has a real place of that name, or another name was typed", () => {
      expect(names("Mushubati", [hill, f("Mushubati", "place/village", "Muhanga District", "Nyamabuye", -2.05, 29.7)])).toEqual(["Mushubati, Muhanga"]);
      expect(names("Mushu", [hill, sector])).toEqual(["Mushubati, Rutsiro"]);
    });
    it("puts the district they typed first", () => {
      expect(names("Mushubati, Muhanga", [sector, hill])[0]).toBe("Mushubati, Muhanga");
      expect(names("mushubati rutsiro district", [hill, sector])[0]).toBe("Mushubati, Rutsiro");
    });
    it("shows both when one district has two, with their sectors", () => {
      const school = (city: string, lon: number) => f("Remera Primary School", "amenity/school", "Rutsiro District", city, -1.9, lon);
      const list = arrangePlaces("Remera Primary School", [school("Rusebeya", 29.466), school("Boneza", 29.3), school("Boneza", 29.301), f("Remera", "place/town", "Ngoma District", undefined, -2.085, 30.558)]);
      expect(list.map((p) => p.sector)).toEqual(["Rusebeya", "Boneza", undefined]);
      expect(sharedName(list)).toBe("Remera Primary School");
    });
    it("never cuts off a district, and leaves out the neighbours", () => {
      const districts = ["Gatsibo", "Ngoma", "Nyaruguru", "Gakenke", "Kamonyi", "Gisagara", "Rutsiro", "Huye"];
      const list = districts.map((d, i) => f("Remera", "place/village", `${d} District`, undefined, -1.6 - i * 0.1, 29.7));
      const abroad = f("Remera", "place/village", "Cyanika", undefined, -1.3, 29.74, "UG");
      expect(arrangePlaces("Remera", [abroad, ...list]).map((p) => p.district)).toEqual(districts);
    });
  });
  describe("our own list", () => {
    const find = (q: string) => searchPlaces(q, new AbortController().signal);
    const says = async (q: string) => (await find(q)).map((p) => `${p.name}, ${p.district}`);
    beforeEach(() => { vi.stubGlobal("fetch", () => Promise.reject(new Error("down"))); });
    afterEach(() => { vi.unstubAllGlobals(); });

    it("finds places in all 30 districts with the shared search down", async () => {
      const districts = [..."Nyarugenge Gasabo Kicukiro Nyagatare Gatsibo Kayonza Kirehe Ngoma Bugesera Rwamagana Rulindo Gakenke Musanze Burera Gicumbi".split(" "),
        ..."Karongi Rutsiro Rubavu Nyabihu Ngororero Rusizi Nyamasheke Kamonyi Muhanga Ruhango Nyanza Huye Gisagara Nyamagabe Nyaruguru".split(" ")];
      const inList = new Set(list.areas.map((x) => x.split("|")[0]));
      expect([...inList].sort()).toEqual([...districts].sort());
      for (const d of districts) expect((await find(d)).length, d).toBeGreaterThan(0);
    });
    it("shows every place of that name, each with its district", async () => {
      expect((await says("Mushubati")).slice(0, 2).sort()).toEqual(["Mushubati, Muhanga", "Mushubati, Rutsiro"]);
      expect((await says("Mushubati Muhanga"))[0]).toBe("Mushubati, Muhanga");
      expect(sharedName(await find("Murambi"))).toBe("Murambi");
    });
    it("never offers a town that only sounds similar", async () => {
      const gatare = await find("Gatare");
      expect(gatare.length).toBeGreaterThan(0);
      expect(gatare.some((p) => p.name === "Nyagatare")).toBe(false);
    });
    it("answers a district's name with places inside it", async () => {
      const rutsiro = await find("Rutsiro");
      expect(rutsiro.length).toBeGreaterThan(3);
      expect(rutsiro.every((p) => p.district === "Rutsiro")).toBe(true);
    });
    it("knows a town by its old name", async () => {
      expect(await says("Butare")).toContain("Huye, Huye");
    });
    it("says so when neither source can tell", async () => {
      await expect(find("Zzyzx")).rejects.toThrow("down");
    });
    it("keeps one pin for a place, whether the shared search answers or not", async () => {
      const pin = async () => (await find("Mushubati")).find((p) => p.district === "Rutsiro")!.coords;
      const alone = await pin();
      vi.stubGlobal("fetch", async () => Response.json({ features: [{ properties: { name: "Mushubati", osm_key: "boundary", osm_value: "administrative", county: "Rutsiro District", countrycode: "RW" }, geometry: { coordinates: [29.4128, -1.9946] } }] }));
      expect(await pin()).toEqual(alone);
    });
    it("never brings back a pin that was checked and found wrong", async () => {
      const [name, lat, lon] = list.wrong[0] as [string, number, number];
      vi.stubGlobal("fetch", async () => Response.json({ features: [{ properties: { name, osm_key: "amenity", osm_value: "hospital", countrycode: "RW" }, geometry: { coordinates: [lon, lat] } }] }));
      for (const p of await find(name)) expect(p.coords).not.toEqual([lat, lon]);
    });
    it("takes a misspelling, but not another place of the same kind", async () => {
      const f = (name: string, value: string) => ({ properties: { name, osm_key: "amenity", osm_value: value, county: "Rusizi District", countrycode: "RW" }, geometry: { coordinates: [28.95, -2.45] } });
      vi.stubGlobal("fetch", async () => Response.json({ features: [f("Gasheke Health Post", "clinic"), f("Zuzuvumba", "bar")] }));
      expect(await find("Gihundwe Health Centre")).toEqual([]);
      expect((await find("Zuzuvunba")).map((p) => p.name)).toEqual(["Zuzuvumba"]);
      // Misspelled, and the shared search only knows one of the two.
      vi.stubGlobal("fetch", async () => Response.json({ features: [f("Mushubati", "place_of_worship")] }));
      expect((await says("Mushubatti")).slice(0, 2).sort()).toEqual(["Mushubati, Muhanga", "Mushubati, Rutsiro"]);
    });
    it("adds what the shared search knows, without showing a place twice", async () => {
      const f = (name: string, lat: number, lon: number) => ({ properties: { name, osm_key: "place", osm_value: "village", countrycode: "RW" }, geometry: { coordinates: [lon, lat] } });
      vi.stubGlobal("fetch", async () => Response.json({ features: [f("Batsinda", -1.9055, 30.0799), f("Batsinda", -2.6, 29.74)] }));
      expect(await says("Batsinda")).toEqual(["Batsinda, Gasabo", "Batsinda, Huye", ...(await says("Batsinda")).slice(2)]);
    });
  });
  it("only measures roads in Rwanda", () => {
    expect(parseRoadKey("-1.94,30.06;-2.08,29.75")).toHaveLength(2);
    for (const bad of ["", "-1.94,30.06", "-1.94,30.06;51.5,0", "a,b;c,d", ",;,"]) expect(parseRoadKey(bad)).toBeNull();
  });
});

describe("days when none of our own cars is free", () => {
  const cfg = { ...DEFAULT_PRICING, carDays: { extra: 15_000, taken: { "2026-11-26": ["sedan"], "2026-11-28": ["sedan"], "2026-12-26": ["sedan"] } } } as PricingConfig;
  const out = (startDate: string, x: object = {}) => ride(121.6, { startDate, time: "07:00", ...x });

  it("adds 15,000 to that car type, on that day only", () => {
    expect(total(out("2026-11-26"), "sedan", cfg)).toBe(179_700 + 15_000);
    expect(total(out("2026-11-27"), "sedan", cfg)).toBe(179_700);
    expect(total(out("2026-11-26"), "suv", cfg)).toBe(total(out("2026-11-26"), "suv"));
    expect(quoteRequest(out("2026-11-26"), "sedan", cfg)?.noCarExtra).toBe(15_000);
  });
  it("in Kigali and to the airport too, but never by cab", () => {
    expect(total(ride(10, { rideMode: "cab", startDate: "2026-11-26" }), "sedan", cfg)).toBe(13_000);
    expect(total(ride(10, { startDate: "2026-11-26" }), "sedan", cfg)).toBe(48_500);
    expect(total(ride(10, { service: "airport", pickup: place(KIGALI_AIRPORT), startDate: "2026-11-26" }), "sedan", cfg)).toBe(40_000);
  });
  it("isn't doubled in the holidays, and counts once per booking", () => {
    expect(total(out("2026-12-26"), "sedan", cfg)).toBe(219_700 + 15_000);
    const back = out("2026-11-26", { returnTrip: true, returnLeg: { date: "2026-11-28", time: "10:00" } });
    expect(total(back, "sedan", cfg)).toBe(total(back)! + 15_000);
  });
  it("leaves Iwacu's tours alone, and never suggests a car that isn't free", () => {
    const tour = { ...ride(10), service: "city_tour" as const, days: 1, startDate: "2026-11-26" };
    expect(total(tour, "sedan", cfg)).toBe(total(tour));
    const near = ride(60.2, { startDate: "2026-11-26" });
    expect(suggestedVehicle(near, "sedan", 2, cfg)?.id).toBe("electric_sedan");
    expect(suggestedVehicle(near, "sedan", 2, { ...cfg, carDays: { extra: 15_000, taken: { "2026-11-26": ["electric_sedan"] } } })).toBeNull();
  });
  it("tells the team", () => {
    const f = out("2026-11-26");
    const q = quoteRequest(f, "sedan", cfg);
    expect(toBookingInput(readBookingRequest({ ...f, vehicleId: "sedan" })!, q, null, null, { road: f.road }).notes).toContain("15,000 RWF was added");
  });
});

describe("inside Kigali or the countryside", () => {
  const f = (x: object) => ({ service: "inter_city" as const, leavesKigali: false, pickup: place(BATSINDA), stops: [], dropoff: place(MUHANGA), ...x });
  it("follows the real places", () => {
    expect(areaOf(f({}))).toBe("country");
    expect(areaOf(f({ dropoff: place(KIGALI_AIRPORT) }))).toBe("kigali");
    expect(areaOf(f({ dropoff: place(KIGALI_AIRPORT), stops: [place(MUHANGA)] }))).toBe("country");
    expect(areaOf(f({ dropoff: { name: "", coords: null } }))).toBeNull();
    expect(areaOf(f({ service: "hourly", dropoff: null }))).toBe("kigali");
    expect(areaOf(f({ service: "hourly", dropoff: null, leavesKigali: true }))).toBeNull();
    expect(areaOf(f({ service: "hourly", dropoff: null, pickup: place(MUHANGA) }))).toBe("country");
  });
});

describe("a pickup that has already gone by", () => {
  const now = Date.parse("2026-12-26T13:03:00Z"); // 15:03 in Kigali
  it.each([
    ["2026-12-26", "11:00", true], ["2026-12-26", "15:02", true], ["2026-12-26", "15:03", false], ["2026-12-26", "23:00", false],
    ["2026-12-26", "", false], ["2026-12-25", "", true], ["2026-12-25", "23:00", true], ["2026-12-27", "00:30", false], ["", "11:00", false],
  ])("%s %s: %s", (date, time, past) => expect(isPast({ date, time }, now)).toBe(past));
});

describe("how the car's days are explained", () => {
  const note = (f: PricingFields, cfg = DEFAULT_PRICING) => {
    const n = carDaysNote(f, quoteRequest(f, "sedan", cfg), cfg);
    return n && [n.why, n.count, n.afterMidnight];
  };
  const day = "2026-11-26";
  it("one way", () => {
    expect(note(ride(60.2, { startDate: day, time: "10:00" }))).toEqual(["part", 1, false]);
    expect(note(ride(121.6, { startDate: day, time: "10:00" }))).toEqual(["one", 1, false]);
    expect(note(ride(250, { startDate: day, time: "06:00" }))).toEqual(["far", 2, false]);
  });
  it("past midnight on a normal day adds nothing, in the holidays the second day is said", () => {
    expect(note(ride(121.6, { startDate: day, time: "20:00" }))).toEqual(["one", 1, true]);
    expect(note(ride(121.6, { startDate: "2026-12-26", time: "20:00" }))).toEqual(["late", 1, false]);
  });
  it("there and back: the same day, or another one", () => {
    const back = (km: number, date: string, time = "17:00") => note(ride(km, { startDate: day, time: "07:00", returnTrip: true, returnLeg: { date, time } }));
    expect(back(121.6, day)).toEqual(["one", 1, false]);
    expect(back(121.6, "2026-11-27")).toEqual(["stays", 2, false]);
    expect(back(121.6, "2026-12-03")?.[0]).toBe("rides");
  });
  it("driver hire out of Kigali; nothing for cabs and rides inside Kigali", () => {
    const hire = (hours: number, time = "08:00") => note(ride(60.2, { service: "hourly", hours, leavesKigali: true, startDate: day, time }));
    expect(hire(5)?.[0]).toBe("part");
    expect(hire(12)).toEqual(["one", 1, false]);
    expect(hire(12, "15:00")).toEqual(["one", 1, true]);
    for (const f of [ride(10), ride(10, { rideMode: "cab" }), ride(30, { rideMode: "cab" })]) expect(note(f)).toBeNull();
  });
});
