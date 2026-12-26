/**
 * Which of our own cars are free, day by day (Admin → Fleet & rates).
 *
 * Collection car_days: one document, _id "live": { extra, days: { "2026-12-27": ["sedan"] }, ours: { … }, updatedAt }.
 * days: none of ours is free. ours: one is. See CarDays in lib/pricing.ts.
 * It appears with the first save. A day that isn't in it is simply not marked, so nothing carries over.
 * getActivePricing() joins it to the rates, so the form and the server price with the same days.
 */
import { DEFAULT_NO_CAR_EXTRA, VEHICLES, todayInRwanda, type CarDayState, type CarDays, type VehicleId } from "@/lib/pricing";
import { isIsoDate } from "@/lib/bookings";
import type { AdminActor } from "@/lib/admin-auth";
import { CMS_TAGS, cachedRead, collection, invalidate } from "./server";
import { obj, type Parsed } from "./parse";
import type { ActivePricing } from "./pricing-config";

const LIVE = "live" as const;
type CarDaysDoc = { _id: typeof LIVE; extra?: number; days?: Record<string, VehicleId[]>; ours?: Record<string, VehicleId[]>; updatedAt: Date; by?: AdminActor };

const carDays = () => collection<CarDaysDoc>("car_days");

const NONE: CarDays = { extra: DEFAULT_NO_CAR_EXTRA, taken: {}, ours: {} };

/** Today and later only: a past day changes no price. */
const fromToday = ({ extra, taken, ours = {} }: CarDays): CarDays => {
  const today = todayInRwanda();
  const ahead = (days: CarDays["taken"]) => Object.fromEntries(Object.entries(days).filter(([d, ids]) => d >= today && ids?.length).sort(([a], [b]) => a.localeCompare(b)));
  return { extra, taken: ahead(taken), ours: ahead(ours) };
};

export async function readCarDays(): Promise<CarDays> {
  const doc = await (await carDays()).findOne({ _id: LIVE });
  return doc ? fromToday({ extra: doc.extra ?? DEFAULT_NO_CAR_EXTRA, taken: doc.days ?? {}, ours: doc.ours ?? {} }) : NONE;
}

const cachedCarDays = cachedRead("car-days:v2", CMS_TAGS.pricing, readCarDays);

/** The rates with the days joined on. Without an answer from the database: no car is marked. */
export async function withDays(active: ActivePricing): Promise<ActivePricing> {
  try {
    return { ...active, config: { ...active.config, carDays: fromToday(await cachedCarDays()) } };
  } catch (err) {
    console.error("[cms] car days unavailable, no car is marked:", err);
    return active;
  }
}

export type CarDaysEdit = { date: string; vehicleId: VehicleId; state: CarDayState } | { extra: number };

export function parseCarDaysEdit(body: unknown): Parsed<CarDaysEdit> {
  const b = obj(body);
  if ("extra" in b) {
    const n = b.extra;
    return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 1_000_000
      ? { ok: true, value: { extra: n } }
      : { ok: false, field: "extra", reason: "outOfRange" };
  }
  if (!isIsoDate(b.date) || b.date < todayInRwanda()) return { ok: false, field: "date", reason: "invalid" };
  const car = VEHICLES.find((v) => v.id === b.vehicleId);
  if (!car) return { ok: false, field: "vehicleId", reason: "invalid" };
  if (b.state !== "ours" && b.state !== "taken" && b.state !== "unmarked") return { ok: false, field: "state", reason: "invalid" };
  return { ok: true, value: { date: b.date, vehicleId: car.id, state: b.state } };
}

/** Saves one choice or the amount. Two people changing different cars at once don't undo each other. */
export async function saveCarDays(edit: CarDaysEdit, by: AdminActor): Promise<CarDays> {
  const set = { updatedAt: new Date(), by };
  let change: object = { $set: { ...set, ...("extra" in edit && { extra: edit.extra }) } };
  if ("state" in edit) {
    const { date, vehicleId, state } = edit;
    const lists = [["taken", `days.${date}`], ["ours", `ours.${date}`]] as const;
    const on = lists.filter(([s]) => s === state).map(([, path]) => [path, vehicleId]);
    const off = lists.filter(([s]) => s !== state).map(([, path]) => [path, vehicleId]);
    change = { $set: set, $pull: Object.fromEntries(off), ...(on.length > 0 && { $addToSet: Object.fromEntries(on) }) };
  }
  await (await carDays()).updateOne({ _id: LIVE }, change, { upsert: true });
  invalidate(CMS_TAGS.pricing);
  return readCarDays();
}
