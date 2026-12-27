"use client";

import dynamic from "next/dynamic";
import React, { useMemo, useRef, useState } from "react";
import { MotionConfig, motion } from "framer-motion";
import Image from "next/image";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArrowLeft, ArrowRight, Bus, Car, CarFront, Check, ClipboardList, Coffee, Compass, Download, Fuel, Images, Loader2, MapPin, MessageCircle, Minus, Plus, Route, Ticket, UserRound, Users, Utensils, X,
  type LucideIcon,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useSolidHeader } from "@/components/chrome/brand-chrome";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSiteContact } from "@/components/site-settings-provider";
import { EMPTY_REQUEST, PHONE, bookingRef, saveBooking } from "@/components/booking-submit";
import { OSMInput } from "@/components/booking-form";
import { whatsAppHref } from "@/lib/cms/site-settings";
import { inHoliday, todayInRwanda, type PricingConfig } from "@/lib/pricing";
import { useHolidayNote } from "@/components/pricing-provider";
import {
  FROM_PRICE_GUESTS, GUEST_GROUPS, MAX_TRIP_GUESTS, TRIP_LEAD_HOURS, fromPrice, entryInActivities, paysInUsd, requiresActivity, tripGroups, activeActivities, activityBlock, activityConflict, activityRwf, basicLunch, carDayRate, carPrice, chargesCarEntry, dayOnly, dayPlan, hasQuotedChildren, isQuotedActivity, mealsIncluded, offersGroupContact, quickPick, tripMaxGuests, earliestTripDate, entryFee, entryFeeUsd, latestPickup, latestTripDate, lunchBudgets, lunchChoicesFor, needsParkGuide, noGuests, payingGuests, pickupMapLink, pickupTimes, startsInTime, suggestedActivity, tripActivities, tripKm,
  quoteTrip, totalGuests, tripPricing, vehicleSeats, vehiclesFor,
  type GuestGroup, type TripId, type LunchChoice, type TripActivity, type TripGuests, type TripPackage, type TripQuote, type TripRates, type TripSelection, type TripVehicle,
} from "@/lib/trips";
import { downloadTripPdf } from "./trip-pdf";

/**
 * A trip's page (Akagera, Nyungwe…). First the packages, each explained with its own button;
 * then six short steps, with the price and the next step always beside them (a bar
 * at the bottom on phones). Prices here are for the customer; the server works them
 * out again from the same rules when the request is sent.
 * Words: messages/*.json, namespace "Trips": Trips.builder for every trip, with a trip's own
 * wording under Trips.<trip>.builder taking its place where it has one.
 */
const STEPS = ["guests", "date", "vehicle", "meals", "activities", "review"] as const;
type StepId = (typeof STEPS)[number];

const PickupMap = dynamic(() => import("./pickup-map"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-muted" />,
});

/** A readable name for a spot picked on the map; its coordinates if none can be found. */
async function placeName([lat, lon]: [number, number]): Promise<string> {
  const fallback = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  try {
    const res = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`);
    const props = (await res.json()).features?.[0]?.properties as Record<string, string> | undefined;
    if (!props) return fallback;
    // With the district (in Kigali "district", elsewhere "county"): many places share a name.
    return [...new Set([props.name, props.street, props.district ?? props.city, props.county].filter(Boolean))].join(", ") || fallback;
  } catch {
    return fallback;
  }
}

/** The server's quote from a saved request, or null when it's missing or not the shape we expect. */
function serverQuote(v: unknown): TripQuote | null {
  const r = v && typeof v === "object" ? (v as Partial<TripQuote>) : null;
  return r && typeof r.total === "number" && typeof r.perGuest === "number" && typeof r.car === "number" && Array.isArray(r.activityFees) ? (r as TripQuote) : null;
}

/** One icon per line of each package's list (Trips.builder.packages.<id>.includes). */
const PACKAGE_ICONS: Record<"basic" | "standard" | "premium", LucideIcon[]> = {
  basic: [Car, Fuel, Compass, Ticket, Utensils, Coffee, Utensils],
  standard: [CarFront, Car, Ticket, Utensils, MapPin],
  premium: [Route, Bus, Utensils, UserRound, ClipboardList],
};

const field = "h-12 bg-background border border-border rounded-xl text-base sm:text-sm font-semibold";
const primaryButton = "rounded-xl bg-primary hover:bg-primary-hover text-white font-extrabold uppercase tracking-widest text-xs inline-flex items-center justify-center gap-2 transition-colors";

function Counter({ value, label, onChange, max = MAX_TRIP_GUESTS }: { value: number; label: string; onChange: (n: number) => void; max?: number }) {
  const t = useTranslations("Trips.builder");
  const button = "h-10 w-10 lg:h-8 lg:w-8 rounded-lg border border-border bg-card flex items-center justify-center hover:border-muted-foreground/50 transition-colors disabled:opacity-30";
  return (
    <div className="flex items-center gap-0.5" role="group" aria-label={label}>
      <button type="button" aria-label={`${t("fewer")}: ${label}`} disabled={value <= 0} onClick={() => onChange(value - 1)} className={button}>
        <Minus className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span className="w-7 text-center text-sm font-extrabold tabular-nums" aria-live="polite">{value}</span>
      <button type="button" aria-label={`${t("more")}: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} className={button}>
        <Plus className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

function Choice({ selected, onClick, title, note, side, sideNote, strongNote = false, disabled = false, role = "radio" }: { strongNote?: boolean; selected: boolean; onClick: () => void; title: string; note?: string; side?: string; sideNote?: string; disabled?: boolean; role?: "radio" | "checkbox" }) {
  return (
    <motion.button type="button" role={role} aria-checked={selected} onClick={onClick} disabled={disabled} whileTap={{ scale: 0.99 }}
      className={`w-full rounded-xl border px-4 py-3 text-left transition-colors flex items-center justify-between gap-4 disabled:opacity-50 ${selected ? "border-primary ring-1 ring-primary bg-primary/5" : "border-border bg-card hover:border-muted-foreground/40"}`}>
      <span className="min-w-0">
        <span className="block text-sm font-extrabold text-foreground">{title}</span>
        {note && <span className="mt-0.5 block text-xs text-muted-foreground leading-snug">{note}</span>}
      </span>
      <span className="shrink-0 flex items-center gap-3">
        {side && (
          <span className="text-right whitespace-nowrap">
            <span className="block text-xs font-extrabold text-foreground tabular-nums">{side}</span>
            {sideNote && <span className={`block text-xs tabular-nums ${strongNote ? "font-extrabold text-foreground" : "text-muted-foreground"}`}>{sideNote}</span>}
          </span>
        )}
        <span className={`h-5 w-5 rounded-full border flex items-center justify-center transition-colors ${selected ? "border-primary bg-primary text-white" : "border-border"}`}>
          {selected && <Check className="h-3 w-3" aria-hidden />}
        </span>
      </span>
    </motion.button>
  );
}

/** A figure that lifts in whenever it changes. */
function Price({ value, className }: { value: string; className: string }) {
  return (
    <motion.p key={value} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className={className}>
      {value}
    </motion.p>
  );
}

/**
 * `activity`: one to start with already picked, when a card for one place opens the trip
 * (/iwacu/trips/volcanoes?activity=bisoke). Ignored when it isn't this trip's.
 * `feel`: that place's own colours on the trip's page (app/globals.css, [data-feel]).
 */
export function TripBuilder({ tripId, rates, pricing, heroImage, recap = true, activity, feel }: { tripId: TripId; rates: TripRates; pricing: PricingConfig; heroImage: string; recap?: boolean; activity?: string; feel?: string }) {
  const tBase = useTranslations("Trips.builder");
  const tTrip = useTranslations(`Trips.${tripId}`);
  /** Trips.builder, with this trip's own wording (Trips.<trip>.builder) where it has one. */
  const t = useMemo(() => {
    const own = (key: string) => tTrip.has(`builder.${key}` as never);
    return Object.assign((key: string, values?: never) => (own(key) ? tTrip(`builder.${key}` as never, values) : tBase(key as never, values)), {
      raw: (key: string) => (own(key) ? tTrip.raw(`builder.${key}` as never) : tBase.raw(key as never)),
      rich: (key: string, values?: never) => (own(key) ? tTrip.rich(`builder.${key}` as never, values) : tBase.rich(key as never, values)),
    }) as unknown as typeof tBase;
  }, [tBase, tTrip]);
  const tRecap = useTranslations("Trips.recap");
  const format = useFormatter();
  const contact = useSiteContact();

  const [stage, setStage] = useState<"packages" | "build">("packages");
  const [step, setStep] = useState<StepId>("guests");
  const [pkg, setPkg] = useState<TripPackage>("basic");
  const [vehicle, setVehicle] = useState<TripVehicle>("comfort");
  const [guests, setGuests] = useState<TripGuests>(noGuests);
  const [nationalities, setNationalities] = useState<(GuestGroup | null)[]>([null]);
  const [date, setDate] = useState("");
  const times = useMemo(() => pickupTimes(rates, tripId), [rates, tripId]);
  const [pickupTime, setPickupTime] = useState(times[times.length - 1] ?? "");
  const [pickupPlace, setPickupPlace] = useState("");
  const [pickupCoords, setPickupCoords] = useState<[number, number] | null>(null);
  const [mapPicks, setMapPicks] = useState(0);
  const latestPick = useRef<[number, number] | null>(null);
  const [lunch, setLunch] = useState<LunchChoice>("buffet");
  const budgets = useMemo(() => lunchBudgets(rates, tripId), [rates, tripId]);
  const [lunchBudget, setLunchBudget] = useState(budgets[0]);
  const [breakfast, setBreakfast] = useState(false);
  const [dinner, setDinner] = useState(false);
  const [activities, setActivities] = useState<TripActivity[]>(() => tripActivities(tripId).filter((a) => a === activity));
  const groups = tripGroups(tripId);
  const [stops, setStops] = useState<string[]>([]);
  const [stay, setStay] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "sent">("idle");
  const [reference, setReference] = useState<string | null>(null);
  /** Once sent: the server's price, the one the request was saved with. */
  const [sentQuote, setSentQuote] = useState<TripQuote | null>(null);
  const [priceChanged, setPriceChanged] = useState(false);

  // The hero sits under a clear header; the steps need a solid one.
  useSolidHeader(stage === "build" || state === "sent");

  const rwf = (n: number) => `${format.number(n)} RWF`;
  /** The dollar and euro amounts beside a fee the park sets in dollars; nothing for one in RWF. */
  const entryApprox = (id: GuestGroup, age: "adult" | "child") => {
    const usd = entryFeeUsd(id, age, tripId);
    return usd === null ? "" : t("approxInline", { usd: format.number(usd), eur: format.number(Math.round((usd * rates.usdToRwf) / rates.eurToRwf)) });
  };
  const pickOnMap = async (spot: [number, number]) => {
    latestPick.current = spot;
    setPickupCoords(spot);
    setError(null);
    const name = await placeName(spot);
    if (latestPick.current !== spot) return; // the pin has moved on since
    setPickupPlace(name);
    setMapPicks((n) => n + 1); // refills the search box with the new name
  };
  const approx = (n: number) => t("approx", { usd: format.number(Math.round(n / rates.usdToRwf)), eur: format.number(Math.round(n / rates.eurToRwf)) });
  /** Guests whose park fees are set in dollars see their dollar and euro amounts in bold. */
  const foreignGuests = groups.some((id) => paysInUsd(id, tripId) && guests[id].adults + guests[id].children > 0);
  const exchangeRates = t("summary.rates", { rate: format.number(rates.usdToRwf), eurRate: format.number(rates.eurToRwf) });
  const backStep = () => {
    if (index === 0) {
      setStage("packages");
      setError(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else goTo(STEPS[index - 1]);
  };
  const selection: TripSelection = {
    tripId, pkg, vehicle, guests, date, pickupTime, pickupPlace: pickupPlace.trim(), pickupCoords, lunch, lunchBudget: lunch === "chosen" ? lunchBudget : 0, breakfast, dinner, guide: needsParkGuide(vehicle, tripId), activities: activeActivities(activities, guests, stay), extraStops: stops.map((x) => x.trim()).filter(Boolean).join("; "), stay,
  };
  const q = quoteTrip(selection, rates, pricing);
  /** The car's rates on the chosen date (quoteTrip works them out itself). */
  const carPricing = tripPricing(date, pricing);
  /** The lowest and highest lunch budget, for the text that explains them. */
  const lunchRange = { from: rwf(lunchBudgets(rates, tripId)[0]), to: rwf(lunchBudgets(rates, tripId).at(-1)!) };
  const holidayText = useHolidayNote();
  const inSeason = inHoliday(date || todayInRwanda(), pricing);
  const seasonLine = inSeason && <p className="text-sm font-semibold text-foreground">{holidayText}</p>;
  /** The safari car has its own price all year. */
  const holidayNote = vehicle !== "safari" && inSeason ? holidayText : null;
  /** The total shows from the first guest on, park fees included, on every step. */
  const showTotal = payingGuests(guests) > 0;
  /** The price the PDF shows: the server's once the request is saved, the browser's until then. */
  const shown = sentQuote ?? q;
  const paying = payingGuests(guests);
  const everyone = totalGuests(guests);
  /** The trip's group size (Admin → Trips) counts everyone together. */
  const groupMax = tripMaxGuests(rates, tripId);
  const counterMax = (value: number) => Math.min(MAX_TRIP_GUESTS, groupMax - everyone + value);
  // A change of guests can put an activity below the park's minimum.
  const allowedActivities = selection.activities;
  /** Camping is the night's stay, so accommodation isn't offered beside it. */
  const camping = allowedActivities.includes("camping") || allowedActivities.includes("campingMihindi");
  const plan = dayPlan(selection);
  const planLabel = (s: (typeof plan)[number]) => [
    s.activity ? t(`activities.${s.id}.name`) : t(`plan.${s.id}`),
    s.until ? t("plan.until", { time: s.until }) : null,
    s.id === "breakfast" || s.id === "dinner" ? t("plan.quoted") : null,
  ].filter(Boolean).join(" · ");
  const planTime = (s: (typeof plan)[number]) => (s.time === "day2" ? t("plan.nextDay") : s.time);
  /** The day as it stands: it follows every activity and meal as it's chosen. */
  const arranged = plan.filter((s) => !s.time);
  // From pickup to Kigali, to the half hour. null when the trip stays the night.
  const dayHours = (() => {
    const back = plan.find((s) => s.id === "kigali" && s.time !== "day2");
    if (!back) return null;
    const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
    const length = (mins(back.time) - mins(plan[0].time) + 1440) % 1440;
    return Math.round(length / 30) / 2;
  })();
  const planList = (
    <>
      <ol className="mt-2 space-y-1">
        {plan.filter((s) => s.time).map((s) => (
          <li key={`${s.time}-${s.id}`} className="flex gap-3 text-sm"><span className="w-12 shrink-0 font-extrabold tabular-nums text-primary">{planTime(s)}</span><span className="min-w-0 text-foreground">{planLabel(s)}</span></li>
        ))}
      </ol>
      {arranged.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-extrabold text-muted-foreground">{t("plan.arranged")}</p>
          <ul className="mt-1 space-y-1 text-sm text-foreground">
            {arranged.map((s) => <li key={s.id}>{planLabel(s)}</li>)}
          </ul>
        </div>
      )}
    </>
  );
  const index = STEPS.indexOf(step);

  const startPackage = (next: TripPackage) => {
    if (next !== pkg || stage === "packages") {
      setPkg(next);
      setVehicle(vehiclesFor(next, tripId)[0]);
      // Basic always has its buffet (and so does a trip whose meals come with the entry). Standard starts at the lowest budget, so the first total isn't inflated.
      setLunch(lunchChoicesFor(next, tripId)[0]);
      setLunchBudget(budgets[0]);
    }
    setStage("build");
    setStep("guests");
    setError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const setCount = (id: GuestGroup, age: "adults" | "children", n: number) => {
    setError(null);
    setGuests((g) => ({ ...g, [id]: { ...g[id], [age]: n } }));
  };

  /** Moves the row's guests to the nationality just picked, so their entry fee follows. */
  const pickNationality = (i: number, next: GuestGroup) => {
    const current = nationalities[i];
    setError(null);
    setNationalities((list) => list.map((x, j) => (j === i ? next : x)));
    setGuests((g) => (current ? { ...g, [current]: { adults: 0, children: 0 }, [next]: g[current] } : g));
  };
  const removeNationality = (i: number) => {
    const current = nationalities[i];
    setNationalities((list) => list.filter((_, j) => j !== i));
    if (current) setGuests((g) => ({ ...g, [current]: { adults: 0, children: 0 } }));
  };

  const stepProblem = (id: StepId): string | null => {
    if (id === "guests") {
      if (paying < 1) return t("errors.guests");
      if (!vehiclesFor(pkg, tripId).some((v) => vehicleSeats(v) >= everyone)) return t("errors.tooMany");
    }
    if (id === "date") {
      if (!date) return t("errors.date");
      // The same checks as the server (readTripSelection in lib/trips.ts).
      if (!startsInTime(date, pickupTime)) return t("errors.leadTime", { hours: TRIP_LEAD_HOURS });
      // A name alone can be two places: only one from the list, the phone's location or the pin will do.
      if (pickupPlace.trim().length < 3 || !pickupCoords) return t("errors.pickup");
    }
    if (id === "vehicle" && !q.fits) return t("errors.vehicleSeats");
    // Where the park entry comes with the activity, the activity is the visit.
    if (id === "activities" && requiresActivity(tripId) && allowedActivities.length === 0) return t("errors.activity");
    return null;
  };
  const goTo = (next: StepId) => {
    // Forward steps must have what they need; going back is always fine.
    for (const s of STEPS.slice(0, STEPS.indexOf(next))) {
      const problem = stepProblem(s);
      if (problem) {
        setStep(s);
        setError(problem);
        return;
      }
    }
    setError(null);
    setStep(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  function guestLines() {
    return GUEST_GROUPS.flatMap((id) => {
      const { adults, children } = guests[id];
      if (!adults && !children) return [];
      return [`${t(`groups.${id}.name`)}: ${t("guestCount", { adults, children })}`];
    }).concat(guests.infants ? [t("infantsCount", { count: guests.infants })] : []);
  }
  function includedLines() {
    return [
      entryInActivities(tripId) ? null : t("included.entry"),
      t("included.vehicle", { vehicle: t(`vehicles.${vehicle}.name`) }),
      vehicle === "safari" ? t("included.safari") : t("included.fuel"),
      vehicle === "safari" && chargesCarEntry(tripId) ? t("included.carEntry") : null,
      vehicle === "safari" ? null : t("included.snacks"),
      mealsIncluded(tripId) ? t("meals.breakfastIncluded") : null,
      lunch === "none" ? null : t(`lunch.${lunch}.name`),
      needsParkGuide(vehicle, tripId) ? t("included.guide") : null,
      ...allowedActivities.filter((a) => !isQuotedActivity(a)).map((a) => t(`activities.${a}.name`)),
    ].filter((l): l is string => l !== null);
  }
  function quotedLines() {
    return [
      breakfast ? t("meals.breakfast") : null,
      dinner ? t("meals.dinner") : null,
      lunch === "none" && pkg !== "basic" ? t("lunch.none.quoted") : null,
      hasQuotedChildren(guests, tripId) ? t("guestsStep.childrenQuoted") : null,
      ...allowedActivities.filter(isQuotedActivity).map((a) => t(`activities.${a}.name`)),
      stay ? t("stay.quoted") : null,
      q.overnight ? t("summary.overnight") : null,
      selection.extraStops ? `${t("activitiesStep.stops")}: ${selection.extraStops}` : null,
    ].filter((l): l is string => l !== null);
  }

  const pdfData = (ref: string | null) => ({
    title: tTrip("name"),
    labels: {
      heading: t("pdf.heading"), reference: t("pdf.reference"), arranged: t("plan.arranged"), details: t("pdf.details"), name: t("fields.name"), phone: t("fields.phone"), date: t("fields.date"), pickup: t("fields.pickup"),
      package: t("pdf.package"), vehicle: t("steps.vehicle"), guests: t("steps.guests"), plan: t("summary.dayPlan"), included: t("summary.included"),
      toQuote: t("summary.toQuote"), note: t("pdf.note"),
      price: shown.hasQuotedItems ? t("summary.totalFrom") : t("summary.total"),
      perGuest: shown.hasQuotedItems ? t("summary.perGuestFrom") : t("summary.perGuest"),
    },
    reference: ref,
    details: {
      name: name.trim(),
      phone: phone.trim(),
      date: format.dateTime(new Date(`${date}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" }),
      pickup: `${pickupTime}, ${pickupPlace.trim()}`,
      package: t(`packages.${pkg}.name`),
      vehicle: t(`vehicles.${vehicle}.name`),
      guests: guestLines(),
    },
    plan: plan.map((s) => ({ time: planTime(s), label: planLabel(s) })),
    included: priceLines(shown).map(([label, value]) => `${label}: ${value}`),
    toQuote: quotedLines(),
    total: rwf(shown.total),
    perGuest: rwf(shown.perGuest),
    usd: `${approx(shown.total)} (${exchangeRates})`,
    usdStrong: foreignGuests,
    contact: `${contact.phone}  |  ${contact.email}`,
    fileName: `SURA-${tTrip("name").replace(/[^A-Za-z0-9]+/g, "-")}-itinerary-${date || "trip"}.pdf`,
  });

  /** The name and number that reserving and the itinerary both need; says which is missing. */
  const hasContact = () => {
    const noName = !name.trim();
    const missing = noName ? t("errors.name") : !PHONE.test(phone.trim()) ? t("errors.phone") : null;
    setError(missing);
    // The message sits at the top of the step, which may be off screen: go to the field itself.
    if (missing) document.getElementById(noName ? "trip-name" : "trip-phone")?.focus();
    return missing === null;
  };

  const submit = async () => {
    if (state === "saving") return;
    // Every step again: the date may have become too soon while the customer was on this page.
    for (const s of STEPS) {
      const problem = stepProblem(s);
      if (problem) {
        setStep(s);
        setError(problem);
        return;
      }
    }
    if (!hasContact()) return;
    setState("saving");
    // Opened now, while it still counts as the customer's click (pop-up blockers).
    const waTab = window.open("", "_blank");
    const saved = await saveBooking({
      ...EMPTY_REQUEST,
      service: "tailored_trip",
      tripPlan: selection,
      destination: tTrip("name"),
      pickup: { name: pickupPlace.trim(), coords: pickupCoords },
      startDate: date,
      time: pickupTime,
      passengers: everyone,
      guests: everyone,
      clientName: name.trim(),
      clientPhone: phone.trim(),
      notes: notes.trim(),
      grandTotal: q.total,
    });
    const ref = saved ? bookingRef(saved.id) : null;
    // One price everywhere: the server's, which the booking was saved with. The browser's only if it couldn't save.
    const final = serverQuote(saved?.tripQuote) ?? q;
    const message = [
      t("whatsapp.header"),
      ref ? `${t("pdf.reference")}: ${ref}` : null,
      "",
      `${t("pdf.package")}: ${t(`packages.${pkg}.name`)}`,
      `${t("steps.vehicle")}: ${t(`vehicles.${vehicle}.name`)}`,
      `${t("fields.date")}: ${date}`,
      `${t("fields.pickup")}: ${pickupTime}, ${pickupPlace.trim()}`,
      pickupCoords ? pickupMapLink(pickupCoords) : null,
      ...guestLines(),
      "",
      ...priceLines(final).map(([label, value]) => `${label}: ${value}`),
      ...quotedLines().map((l) => `${t("summary.toQuote")}: ${l}`),
      holidayNote,
      `${final.hasQuotedItems ? t("summary.totalFrom") : t("summary.total")}: ${rwf(final.total)}`,
      foreignGuests ? `*${approx(final.total)}*` : null,
      "",
      `${t("fields.name")}: ${name.trim()}`,
      `${t("fields.phone")}: ${phone.trim()}`,
      notes.trim() ? `${t("fields.notes")}: ${notes.trim()}` : null,
    ].filter((l): l is string => l !== null).join("\n");
    const url = whatsAppHref(contact.whatsapp, message);
    if (waTab) waTab.location.assign(url);
    else window.location.assign(url);
    setReference(ref);
    setSentQuote(final);
    setPriceChanged(saved !== null && final.total !== q.total);
    setState("sent");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /** Each amount that adds up to the quote's total. */
  const priceLines = (quote: TripQuote): [label: string, value: string, note?: string][] => {
    const dayRate = carDayRate(vehicle, carPricing);
    // Park fees first: they're the park's, fixed, and the part a car's price alone leaves out.
    const lines: [label: string, value: string, note?: string][] = [];
    if (!entryInActivities(tripId)) lines.push([t("included.entry"), rwf(quote.entry)]);
    lines.push([t("included.vehicle", { vehicle: t(`vehicles.${vehicle}.name`) }), rwf(quote.car), t(`vehicles.${vehicle}.priceNote`, {
      km: format.number(tripKm(rates, tripId)), rate: rwf(dayRate ?? 0), base: rwf(carDayRate("comfort", carPricing) ?? 0), usd: format.number(rates.safariCarUsd),
    })]);
    if (quote.lunch > 0) lines.push([t(`lunch.${lunch}.name`), rwf(quote.lunch)]);
    // Meals that come with the entry (Bigogwe's farm day) are shown as included, not left out.
    if (mealsIncluded(tripId)) {
      lines.push([t("meals.breakfastIncluded"), t("summary.included")]);
      if (quote.lunch === 0 && lunch === "buffet") lines.push([t("lunch.buffet.name"), t("summary.included")]);
    }
    if (vehicle === "safari") lines.push([t("included.safari"), t("summary.included")]);
    if (quote.guide > 0) lines.push([t("included.guide"), rwf(quote.guide)]);
    if (vehicle !== "safari") lines.push([t("included.snacks"), rwf(quote.snacks)]);
    if (quote.vehicleFee > 0) lines.push([t("included.carEntry"), rwf(quote.vehicleFee)]);
    for (const { id, rwf: fee } of quote.activityFees) {
      // An activity with no price yet is under "Team will quote", not here.
      if (isQuotedActivity(id)) continue;
      lines.push([t(`activities.${id}.name`), fee === 0 ? t("summary.included") : rwf(fee)]);
    }
    return lines;
  };

  const summary = (
    <div className="rounded-2xl bg-card ring-1 ring-black/5 shadow-xl shadow-black/5 p-5 space-y-3">
      <div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-extrabold text-foreground">{t("summary.title")}</p>
          {step === "review" && (
            <button type="button" onClick={() => { if (hasContact()) void downloadTripPdf(pdfData(null)); }}
              className="min-h-10 shrink-0 rounded-lg border border-border bg-background px-3 text-xs font-extrabold inline-flex items-center gap-1.5 hover:border-muted-foreground/50 transition-colors">
              <Download className="h-3.5 w-3.5" aria-hidden /> {t("reviewStep.pdf")}
            </button>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("summary.who", { guests: everyone, vehicle: t(`vehicles.${vehicle}.name`) })}</p>
        {guestLines().map((l) => <p key={l} className="mt-0.5 text-xs font-semibold text-foreground">{l}</p>)}
      </div>
      <ul className="space-y-1.5 border-t border-border pt-3 text-xs font-semibold text-foreground">
        {showTotal ? priceLines(q).map(([label, value, note]) => (
          <li key={label}>
            <div className="flex items-baseline justify-between gap-3"><span>{label}</span><span className="shrink-0 tabular-nums">{value}</span></div>
            {note && step === "review" && <p className="mt-0.5 font-normal leading-snug text-muted-foreground">{note}</p>}
          </li>
        )) : includedLines().map((l) => (
          <li key={l} className="flex gap-2"><Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />{l}</li>
        ))}
      </ul>
      {quotedLines().length > 0 && (
        <div className="border-t border-border pt-3">
          <p className="text-xs font-extrabold text-muted-foreground">{t("summary.toQuote")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{quotedLines().join(", ")}</p>
        </div>
      )}
      {!showTotal ? (
        <p className="border-t border-border pt-3 text-xs font-semibold text-muted-foreground">{t("summary.totalLater")}</p>
      ) : <div className="border-t border-border pt-3" aria-live="polite">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-extrabold text-foreground">{q.hasQuotedItems ? t("summary.totalFrom") : t("summary.total")}</p>
          <Price value={rwf(q.total)} className="text-xl font-extrabold tracking-tight text-foreground tabular-nums" />
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-3">
          <p className="text-xs font-semibold text-muted-foreground">{q.hasQuotedItems ? t("summary.perGuestFrom") : t("summary.perGuest")}</p>
          <Price value={rwf(q.perGuest)} className="text-xs font-semibold text-muted-foreground tabular-nums" />
        </div>
        {holidayNote && <p className="mt-2 text-sm font-semibold text-foreground/80">{holidayNote}</p>}
        <p className="mt-2 text-xs text-muted-foreground">
          <span className={foreignGuests ? "text-sm font-extrabold text-foreground" : undefined}>{approx(q.total)}</span>
          {" "}({exchangeRates})
          {rates.rateUpdatedAt && <> · {t("summary.updated", { date: format.dateTime(new Date(rates.rateUpdatedAt), { dateStyle: "medium" }) })}</>}
        </p>
      </div>}
    </div>
  );

  const content = () => {
    if (state === "sent") {
      return (
        <motion.div key="sent" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-2xl rounded-2xl bg-card ring-1 ring-black/5 shadow-xl p-8 text-center space-y-5">
          <motion.div initial={{ scale: 0.6 }} animate={{ scale: 1 }} className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/10"><Check className="h-7 w-7 text-primary" aria-hidden /></motion.div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">{t("sent.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("sent.text")}</p>
          {priceChanged && <p role="status" className="rounded-lg bg-muted px-4 py-3 text-sm font-semibold text-foreground">{t("sent.priceChanged")}</p>}
          {!reference && <p role="status" className="rounded-lg bg-muted px-4 py-3 text-sm font-semibold text-foreground">{t("sent.notSaved")}</p>}
          {reference && <p className="font-mono text-xl font-bold text-foreground">{reference}</p>}
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
            <button type="button" onClick={() => void downloadTripPdf(pdfData(reference))} className={`h-14 px-6 ${primaryButton}`}>
              <Download className="h-4 w-4" aria-hidden /> {t("sent.pdf")}
            </button>
            <Link href="/iwacu/trips" className="h-14 px-6 rounded-xl border border-border bg-card font-extrabold uppercase tracking-widest text-xs inline-flex items-center justify-center">
              {t("sent.back")}
            </Link>
          </div>
        </motion.div>
      );
    }

    if (stage === "packages") {
      const ids = ["basic", "standard", "premium"] as const;
      return (
        <motion.div key="packages" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          {/* The same opening as the other Iwacu pages. */}
          <section className="relative -mt-[calc(var(--header-h)+1rem)] short:-mt-[calc(var(--header-h)+0.5rem)] left-1/2 w-screen -translate-x-1/2 h-[50vh] min-h-[400px] short:min-h-[300px] pt-[var(--header-h)] pb-14 flex items-center justify-center overflow-hidden bg-foreground">
            <Image src={heroImage} alt="" fill priority unoptimized={heroImage.startsWith("https://")} sizes="100vw" className="object-cover" />
            <span aria-hidden className="trip-hero-tint absolute inset-0" />
            <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: "easeOut" }} className="relative z-10 text-center px-6 max-w-4xl flex flex-col items-center gap-4">
              <div className="flex flex-wrap justify-center gap-2">
                <Link href="/iwacu/trips" className="inline-flex min-h-10 items-center gap-2 px-4 border border-white/20 bg-black/50 backdrop-blur-md rounded-2xl text-xs font-bold uppercase tracking-widest text-white">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> {t("back")}
                </Link>
                {recap && (
                  <Link href={`/iwacu/trips/${tripId}/recap`} className="inline-flex min-h-10 items-center gap-2 px-4 border border-white/20 bg-black/50 backdrop-blur-md rounded-2xl text-xs font-bold uppercase tracking-widest text-white">
                    <Images className="h-3.5 w-3.5" aria-hidden /> {tRecap("button")}
                  </Link>
                )}
              </div>
              <h1 className="text-4xl md:text-7xl font-extrabold text-white uppercase tracking-tighter leading-[0.95]">{tTrip("name")}</h1>
              <p className="text-white font-medium text-sm md:text-lg max-w-2xl">{tTrip("intro")}</p>
            </motion.div>
          </section>

          {/* A soft colour panel with the promise and the button, then what's included below it. */}
          <div className="relative z-10 -mt-14 grid gap-4 md:grid-cols-3">
            {ids.map((id, i) => {
              const button = "h-14 w-full rounded-full bg-foreground hover:bg-primary text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 transition-colors";
              return (
                <motion.article key={id} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: i * 0.1, ease: "easeOut" }} whileHover={{ y: -6 }}
                  className="group flex flex-col rounded-[1.75rem] bg-card p-2 shadow-2xl shadow-black/15 ring-2 ring-transparent transition-colors duration-300 hover:bg-foreground hover:ring-secondary focus-within:bg-foreground focus-within:ring-secondary">
                  <div className="rounded-[1.25rem] bg-gradient-to-br from-primary/20 via-background to-secondary/45 p-5 transition-colors duration-300 group-hover:from-secondary group-hover:via-secondary/80 group-hover:to-secondary/60 group-focus-within:from-secondary group-focus-within:via-secondary/80 group-focus-within:to-secondary/60">
                    <span className="inline-flex rounded-full bg-card px-4 py-1.5 text-sm font-bold text-foreground shadow-sm">{t("packageLabel", { name: t(`packages.${id}.name`) })}</span>
                    <h2 className="mt-5 text-3xl font-extrabold tracking-tight text-foreground">{t(`packages.${id}.tier`)}</h2>
                    <p className="mt-2 min-h-12 text-sm leading-relaxed text-foreground/80">{t(`packages.${id}.note`)}</p>
                    {id !== "premium" && (() => {
                      const from = fromPrice(tripId, id, rates, pricing);
                      return (
                        <div className="mt-4">
                          <p className="text-lg font-extrabold tracking-tight text-foreground tabular-nums">{t("packages.from", { price: rwf(from.perGuest) })}</p>
                          <p className="text-xs font-semibold text-foreground/75">{approx(from.perGuest)} · {t("packages.fromNote", { count: FROM_PRICE_GUESTS })}</p>
                        </div>
                      );
                    })()}
                    <div className="mt-5">
                      {id === "premium" ? (
                        <a href={whatsAppHref(contact.whatsapp, t("packages.premium.whatsappText"))} target="_blank" rel="noopener noreferrer" className={button}>
                          <MessageCircle className="h-4 w-4" aria-hidden /> {t("packages.premium.cta")}
                        </a>
                      ) : (
                        <button type="button" onClick={() => startPackage(id)} className={button}>
                          {t(`packages.${id}.cta`)} <ArrowRight className="h-4 w-4" aria-hidden />
                        </button>
                      )}
                    </div>
                  </div>
                  <ul className="space-y-3 p-5 text-sm text-muted-foreground transition-colors duration-300 group-hover:text-white/85 group-focus-within:text-white/85">
                    {(t.raw(`packages.${id}.includes`) as string[]).map((line, j) => {
                      // Each line's icon, where this trip's list matches Akagera's; a tick otherwise.
                      const Icon = (tripId === "akagera" ? PACKAGE_ICONS[id][j] : undefined) ?? Check;
                      return <li key={line} className="flex gap-3"><Icon className="mt-0.5 h-4 w-4 shrink-0 text-foreground/70 transition-colors group-hover:text-secondary group-focus-within:text-secondary" aria-hidden />{line}</li>;
                    })}
                  </ul>
                </motion.article>
              );
            })}
          </div>

          {/* How a reservation goes, so nobody wonders what happens after the button. */}
          <section className="mt-6" aria-labelledby="route-heading">
            <h2 id="route-heading" className="text-xs font-extrabold uppercase tracking-widest text-primary">{t("route.title")}</h2>
            <ol className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {(["choose", "build", "send", "confirm"] as const).map((id, i) => (
                <li key={id} className="rounded-xl bg-card ring-1 ring-black/5 p-4">
                  <p className="text-xs font-extrabold text-primary tabular-nums">{i + 1}</p>
                  <p className="mt-1 text-sm font-extrabold text-foreground">{t(`route.${id}.title`)}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{t(`route.${id}.text`)}</p>
                </li>
              ))}
            </ol>
          </section>
        </motion.div>
      );
    }

    return (
      <motion.div key="build" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        {/* One slim line: where you are, and a way back to the packages. */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h1 className="text-xl font-extrabold tracking-tight text-foreground">
            {tTrip("name")} <span className="text-primary">· {t(`packages.${pkg}.name`)}</span>
          </h1>
          <button type="button" onClick={() => setStage("packages")} className="min-h-10 text-xs font-extrabold uppercase tracking-widest text-muted-foreground hover:text-foreground">
            {t("changePackage")}
          </button>
        </div>

        <nav aria-label={t("stepsLabel")} className="mt-2">
          <ol className="grid grid-cols-6 gap-1.5">
            {STEPS.map((s, i) => (
              <li key={s}>
                <button type="button" onClick={() => goTo(s)} aria-current={s === step ? "step" : undefined} className="w-full text-left">
                  <span className="relative block h-1 rounded-full bg-muted overflow-hidden">
                    {i < index && <span className="absolute inset-0 bg-primary" />}
                    {i === index && <motion.span layoutId="trip-step" className="absolute inset-0 bg-primary" />}
                  </span>
                  <span className={`mt-1.5 hidden sm:block truncate text-xs font-extrabold ${i === index ? "text-primary" : "text-muted-foreground"}`}>
                    {i + 1} {t(`steps.${s}`)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-3 short:mt-2 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] items-start">
          <section className="rounded-2xl bg-card ring-1 ring-black/5 shadow-xl shadow-black/5 p-4 sm:p-5 short:py-3 overflow-clip">
            <p className="sm:hidden text-xs font-extrabold uppercase tracking-widest text-primary">{t("stepOf", { step: index + 1, total: STEPS.length })}</p>
            <motion.div key={step} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.2 }}>
              <h2 className="text-lg font-extrabold tracking-tight text-foreground">{t(`stepTitles.${step}`)}</h2>
              {error && <p role="alert" className="mt-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm font-semibold text-destructive">{error}</p>}
              {stepBody()}
            </motion.div>
          </section>

          <aside className="hidden lg:block lg:sticky lg:top-[calc(var(--header-h)+0.75rem)] space-y-3">
            {summary}
            <div className="flex gap-2">
              <button type="button" aria-label={index === 0 ? t("changePackage") : t("backStep")} onClick={backStep} className="h-12 w-12 shrink-0 rounded-xl border border-border bg-card inline-flex items-center justify-center">
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </button>
              {step !== "review" && (
                <button type="button" onClick={() => goTo(STEPS[index + 1])} className={`h-12 flex-1 px-3 ${primaryButton}`}>
                  {t("next", { step: t(`steps.${STEPS[index + 1]}`) })} <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
                </button>
              )}
            </div>
          </aside>
        </div>

        {/* Phones: the grand total and the next step stay at the bottom of the screen. */}
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur-sm px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            {showTotal ? (
              <div className="min-w-0">
                <p className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5"><Users className="h-3.5 w-3.5" aria-hidden />{q.hasQuotedItems ? t("summary.totalFrom") : t("summary.total")}</p>
                <Price value={rwf(q.total)} className="text-lg font-extrabold tabular-nums text-foreground" />
                {foreignGuests && <p className="text-xs font-extrabold tabular-nums text-foreground">{approx(q.total)}</p>}
              </div>
            ) : (
              <p className="min-w-0 text-xs font-semibold text-muted-foreground">{t("summary.totalLater")}</p>
            )}
            <div className="flex gap-2">
              <button type="button" aria-label={index === 0 ? t("changePackage") : t("backStep")} onClick={backStep} className="h-12 w-12 rounded-xl border border-border bg-card inline-flex items-center justify-center">
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </button>
              {step !== "review" && (
                <button type="button" onClick={() => goTo(STEPS[index + 1])} className={`h-12 px-5 ${primaryButton}`}>
                  {t("nextShort")} <ArrowRight className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    );
  };

  function stepBody() {
    switch (step) {
      case "guests":
        return (
          <div className="mt-3 short:mt-1">
            {/* One row per nationality: nothing is counted until one is picked, so the entry fee is never a guess. */}
            <ul className="divide-y divide-border">
              {nationalities.map((id, i) => (
                <li key={i} className="grid gap-2 py-2 short:py-1 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-end sm:gap-x-4 px-1">
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor={`trip-nationality-${i}`}>{t("guestsStep.nationality")}</Label>
                    <select id={`trip-nationality-${i}`} value={id ?? ""} onChange={(e) => pickNationality(i, e.target.value as GuestGroup)} className={`${field} h-10 w-full px-3`}>
                      <option value="" disabled>{t("guestsStep.choose")}</option>
                      {groups.filter((g) => g === id || !nationalities.includes(g)).map((g) => (
                        <option key={g} value={g}>{t(`groups.${g}.name`)}</option>
                      ))}
                    </select>
                    {id && !entryInActivities(tripId) && (
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {t.rich("guestsStep.entry", {
                          adult: rwf(entryFee(id, "adult", rates, pricing, tripId)), adultApprox: entryApprox(id, "adult"),
                          child: rwf(entryFee(id, "child", rates, pricing, tripId)), childApprox: entryApprox(id, "child"),
                          b: (chunks) => <strong className="font-extrabold text-foreground">{chunks}</strong>,
                        })}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <span className="block text-xs font-semibold text-muted-foreground sm:mb-1 sm:text-center">{t("guestsStep.adultsShort")}</span>
                    {id ? <Counter value={guests[id].adults} label={`${t(`groups.${id}.name`)}, ${t("guestsStep.adultsShort")}`} max={counterMax(guests[id].adults)} onChange={(n) => setCount(id, "adults", n)} /> : <span className="block h-10 lg:h-8 w-24" />}
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <span className="block text-xs font-semibold text-muted-foreground sm:mb-1 sm:text-center">{t("guestsStep.childrenShort")}</span>
                    {id ? <Counter value={guests[id].children} label={`${t(`groups.${id}.name`)}, ${t("guestsStep.childrenShort")}`} max={counterMax(guests[id].children)} onChange={(n) => setCount(id, "children", n)} /> : <span className="block h-10 lg:h-8 w-24" />}
                  </div>
                  <button type="button" aria-label={t("guestsStep.remove")} disabled={nationalities.length === 1} onClick={() => removeNationality(i)}
                    className="justify-self-end h-10 w-10 lg:h-8 lg:w-8 rounded-lg border border-border bg-card inline-flex items-center justify-center hover:text-destructive disabled:opacity-30">
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              ))}
              {nationalities.length < groups.length && (
                <li className="py-2 short:py-1 px-1">
                  <button type="button" onClick={() => setNationalities((list) => [...list, null])}
                    className="min-h-10 px-3 rounded-xl border border-dashed border-border font-extrabold uppercase tracking-widest text-xs inline-flex items-center gap-2 hover:border-muted-foreground/50">
                    <Plus className="h-4 w-4" aria-hidden /> {t("guestsStep.add")}
                  </button>
                </li>
              )}
              <li className="flex items-center justify-between gap-3 py-2 short:py-1 px-1">
                <span className="text-sm font-extrabold text-foreground">{t("guestsStep.infants")}</span>
                <Counter value={guests.infants} label={t("guestsStep.infants")} max={counterMax(guests.infants)} onChange={(n) => { setError(null); setGuests((g) => ({ ...g, infants: n })); }} />
              </li>
            </ul>
            {/* A bigger group (Bigogwe, over 6) can plan it with the team instead, cars and all. */}
            {offersGroupContact(everyone, rates, tripId) && (
              <div className="mt-3 rounded-xl border border-dashed border-primary/60 bg-primary/5 p-3 flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-sm font-extrabold text-foreground">{t("guestsStep.groupTitle", { count: everyone })}</span>
                  <span className="block text-xs text-muted-foreground">{t("guestsStep.groupNote")}</span>
                </span>
                <a href={whatsAppHref(contact.whatsapp, t("guestsStep.groupWhatsapp", { count: everyone }))} target="_blank" rel="noopener noreferrer"
                  className={`min-h-10 px-4 shrink-0 ${primaryButton}`}>
                  <MessageCircle className="h-4 w-4" aria-hidden /> {t("guestsStep.groupCta")}
                </a>
              </div>
            )}
            {entryInActivities(tripId) && <p className="mt-2 short:mt-1 text-xs font-semibold text-foreground">{t("guestsStep.entryInActivities")}</p>}
            <p className="mt-2 short:mt-1 text-xs text-muted-foreground">{t("guestsStep.papers")}</p>
          </div>
        );
      case "date":
        return (
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="trip-date">{t("fields.date")}</Label>
              <Input id="trip-date" type="date" min={earliestTripDate(rates, undefined, tripId)} max={latestTripDate()} value={date} onChange={(e) => setDate(e.target.value)} className={field} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="trip-time">{t("fields.pickupTime")}</Label>
              <select id="trip-time" value={pickupTime} onChange={(e) => setPickupTime(e.target.value)} className={`${field} w-full px-4`}>
                {times.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <OSMInput key={mapPicks} label={t("fields.pickup")} icon={MapPin} showGPS defaultValue={pickupPlace} mustChoose={{ chosen: pickupCoords !== null }}
                onType={(text) => { latestPick.current = null; setPickupCoords(null); setPickupPlace(text); }}
                onSelect={(spot, name) => { latestPick.current = spot; setPickupCoords(spot); setPickupPlace(name); setError(null); }} />
              <div className="relative isolate h-52 overflow-hidden rounded-xl border border-border bg-muted/40">
                <PickupMap position={pickupCoords} onPick={(spot) => void pickOnMap(spot)} />
              </div>
              <p className="text-xs text-muted-foreground">{t("dateStep.mapHint")}</p>
              {holidayNote && seasonLine}
              <p className="text-xs text-muted-foreground">{t("dateStep.hint", { time: latestPickup(rates, tripId) })}</p>
              <p className="text-xs font-semibold text-foreground">{t("dateStep.roundTrip")}</p>
              <p className="text-xs text-muted-foreground">{t("dateStep.terrain")}</p>
              <p className="text-xs font-semibold text-foreground">{t("dateStep.fullDay")}</p>
            </div>
          </div>
        );
      case "vehicle":
        return (
          <div className="mt-3 space-y-2" role="radiogroup" aria-label={t("steps.vehicle")}>
            <p className="text-sm text-muted-foreground">{t("vehicleStep.hint")}</p>
            <p className="text-xs font-semibold text-foreground">{t("vehicleStep.totals")}</p>
            {seasonLine}
            {vehiclesFor(pkg, tripId).map((v) => {
              // The whole trip with this car, park fees included: never the car alone.
              const total = quoteTrip({ ...selection, vehicle: v }, rates, pricing).total;
              return (
                <Choice key={v} selected={vehicle === v} onClick={() => setVehicle(v)} title={t(`vehicles.${v}.name`)}
                  note={`${t(`vehicles.${v}.note`)} ${t("vehicleStep.seats", { seats: vehicleSeats(v) })} ${t("vehicleStep.carPart", { price: rwf(carPrice(v, rates, carPricing, tripId)) })}`}
                  side={rwf(total)} sideNote={approx(total)} strongNote={foreignGuests} />
              );
            })}
            {!q.fits && <p role="alert" className="text-sm font-semibold text-destructive">{t("errors.vehicleSeats")}</p>}
          </div>
        );
      case "meals":
        return (
          <div className="mt-3 space-y-2">
            <div className="space-y-2" role="radiogroup" aria-label={t("meals.lunch")}>
              {lunchChoicesFor(pkg, tripId).map((c) => (
                <Choice key={c} selected={lunch === c} onClick={() => setLunch(c)} title={t(`lunch.${c}.name`)} note={t(`lunch.${c}.note`, lunchRange)}
                  side={c === "none" ? undefined : c === "buffet" && basicLunch(rates, tripId) === 0 ? t("summary.included") : t("perGuestPrice", { price: rwf(c === "buffet" ? basicLunch(rates, tripId) : lunchBudget) })} />
              ))}
            </div>
            {/* Standard: the customer sets how much lunch costs per guest. */}
            {lunch === "chosen" && (
              <div className="space-y-1.5">
                <Label htmlFor="trip-lunch-budget">{t("lunch.chosen.budget")}</Label>
                <select id="trip-lunch-budget" value={lunchBudget} onChange={(e) => setLunchBudget(Number(e.target.value))} className={`${field} w-full px-4`}>
                  {budgets.map((n) => <option key={n} value={n}>{t("perGuestPrice", { price: rwf(n) })}</option>)}
                </select>
                <p className="text-xs text-muted-foreground">{t("lunch.chosen.budgetHint")}</p>
              </div>
            )}
            {/* Where breakfast comes with the entry (Bigogwe's farm day), it's shown as included, not offered. */}
            {mealsIncluded(tripId) && (
              <div className="w-full rounded-xl border border-primary bg-primary/5 px-4 py-3 flex items-center justify-between gap-4">
                <span className="text-sm font-extrabold text-foreground">{t("meals.breakfastIncluded")}</span>
                <span className="shrink-0 text-xs font-extrabold text-foreground">{t("summary.included")}</span>
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {!mealsIncluded(tripId) && <Choice role="checkbox" selected={breakfast} onClick={() => setBreakfast(!breakfast)} title={t("meals.breakfast")} note={t("meals.quoted")} />}
              <Choice role="checkbox" selected={dinner} onClick={() => setDinner(!dinner)} title={t("meals.dinner")} note={t("meals.quoted")} />
            </div>
          </div>
        );
      case "activities":
        return (
          <div className="mt-3 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
          <div className="min-w-0 space-y-2">
            {/* A one-day round trip unless they stay the night: accommodation opens the night activities. */}
            {!dayOnly(tripId) && <div className="space-y-1.5">
              <p className="text-sm font-extrabold text-foreground">{t("stay.title")}</p>
              <Choice role="checkbox" selected={stay} disabled={camping} onClick={() => setStay(!stay)} title={t("stay.name")}
                note={camping ? t("stay.camping") : t("stay.note")} side={t("plan.quoted")} />
            </div>}
            <p className="text-sm text-muted-foreground">{t("activitiesStep.hint")}</p>
            {/* The team's recommended day, ticked in one go. Each stays its own choice after. */}
            {quickPick(tripId).length > 0 && (() => {
              const picks = quickPick(tripId);
              const all = picks.every((a) => allowedActivities.includes(a));
              return (
                <div className="rounded-xl border border-dashed border-primary/60 bg-primary/5 p-3 flex flex-wrap items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-sm font-extrabold text-foreground">{t("activitiesStep.quickPick")}</span>
                    <span className="block text-xs text-muted-foreground">{picks.map((a) => t(`activities.${a}.name`)).join(", ")}</span>
                  </span>
                  <button type="button" disabled={all} onClick={() => setActivities((list) => [...list, ...picks.filter((a) => !list.includes(a))])}
                    className={`min-h-10 px-4 shrink-0 disabled:opacity-50 ${primaryButton}`}>
                    {all ? <><Check className="h-4 w-4" aria-hidden /> {t("activitiesStep.quickPicked")}</> : t("activitiesStep.quickPickButton")}
                  </button>
                </div>
              );
            })()}
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 2xl:grid-cols-2">
              {tripActivities(tripId).map((a) => {
                  const block = activityBlock(a, guests);
                  const price = activityRwf(a, guests, rates, pricing);
                  const selected = allowedActivities.includes(a);
                  const conflict = selected ? null : activityConflict(a, allowedActivities, stay);
                  const why = !conflict ? null
                    : conflict.other === "stay" ? (conflict.kind === "needs" ? t("activitiesStep.needsStay") : t("activitiesStep.instead", { name: t("stay.name") }))
                    : t(`activitiesStep.${conflict.kind}`, { name: t(`activities.${conflict.other}.name`) });
                  return (
                    <Choice key={a} role="checkbox" selected={selected} disabled={price === null || conflict !== null} title={a === suggestedActivity(tripId) ? `${t(`activities.${a}.name`)} · ${t("activitiesStep.suggested")}` : t(`activities.${a}.name`)} note={why ?? t(`activities.${a}.note`)}
                      side={block ? (block.kind === "age" ? t("activitiesStep.ageLimit", { count: block.count }) : t(block.kind === "min" ? "activitiesStep.minGuests" : "activitiesStep.maxGuests", { count: block.count })) : isQuotedActivity(a) ? t("plan.quoted") : price === 0 ? t("summary.included") : rwf(price ?? 0)}
                      sideNote={!price || !foreignGuests ? undefined : approx(price)} strongNote={foreignGuests}
                      onClick={() => setActivities((list) => (list.includes(a) ? list.filter((x) => x !== a) : [...list, a]))} />
                  );
              })}
            </div>
            {pkg === "standard" && (
              <div className="space-y-2 pt-1">
                <p className="text-sm font-extrabold text-foreground">{t("activitiesStep.stops")}</p>
                {stops.map((stop, i) => (
                  <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex gap-2">
                    <Input value={stop} maxLength={60} aria-label={`${t("activitiesStep.stop")} ${i + 1}`} placeholder={t("activitiesStep.stopsPlaceholder")}
                      onChange={(e) => setStops((list) => list.map((x, j) => (j === i ? e.target.value : x)))} className={field} />
                    <button type="button" aria-label={`${t("activitiesStep.removeStop")} ${i + 1}`} onClick={() => setStops((list) => list.filter((_, j) => j !== i))}
                      className="h-12 w-12 shrink-0 rounded-xl border border-border bg-card inline-flex items-center justify-center hover:text-destructive">
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  </motion.div>
                ))}
                {stops.length < 4 && (
                  <button type="button" onClick={() => setStops((list) => [...list, ""])}
                    className="min-h-11 px-4 rounded-xl border border-dashed border-border font-extrabold uppercase tracking-widest text-xs inline-flex items-center gap-2 hover:border-muted-foreground/50">
                    <Plus className="h-4 w-4" aria-hidden /> {t("activitiesStep.addStop")}
                  </button>
                )}
                <p className="text-xs text-muted-foreground">{t("activitiesStep.stopsHint")}</p>
              </div>
            )}
          </div>
          <div className="rounded-xl bg-muted/40 p-4 lg:sticky lg:top-[calc(var(--header-h)+0.75rem)]">
            <h3 className="text-xs font-extrabold uppercase tracking-widest text-muted-foreground">{t("summary.dayPlan")}</h3>
            {planList}
          </div>
          </div>
        );
      case "review":
        return (
          <div className="mt-3 grid gap-5 xl:grid-cols-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-widest text-muted-foreground">{t("summary.dayPlan")}</h3>
              {planList}
              {dayHours !== null && <p className="mt-2 text-xs font-semibold text-foreground">{t("reviewStep.dayLength", { hours: format.number(dayHours) })}</p>}
              <p className="mt-2 text-xs text-muted-foreground">{t("reviewStep.planNote")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("dateStep.terrain")}</p>
              <div className="mt-4 lg:hidden">{summary}</div>
            </div>
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="trip-name">{t("fields.name")}</Label>
                  <Input id="trip-name" value={name} maxLength={80} autoComplete="name" onChange={(e) => setName(e.target.value)} className={field} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="trip-phone">{t("fields.phone")}</Label>
                  <Input id="trip-phone" type="tel" value={phone} maxLength={30} autoComplete="tel" placeholder="+250 7…" onChange={(e) => setPhone(e.target.value)} className={field} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="trip-notes">{t("fields.notes")}</Label>
                <Textarea id="trip-notes" rows={2} value={notes} maxLength={600} onChange={(e) => setNotes(e.target.value)} />
              </div>
              <button type="button" disabled={state === "saving"} onClick={() => void submit()} className={`w-full h-12 px-6 disabled:opacity-70 ${primaryButton}`}>
                {state === "saving" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MessageCircle className="h-4 w-4" aria-hidden />}
                {state === "saving" ? t("reviewStep.sending") : t("reviewStep.send")}
              </button>
              <p className="text-xs text-muted-foreground">{t("reviewStep.confirmNote")}</p>
              {/* A park's own rules for visitors, like Nyungwe's registration and cancellation charges. */}
              {(["parkNote", "cancellation"] as const).filter((k) => tTrip.has(`builder.reviewStep.${k}` as never)).map((k) => (
                <p key={k} className="text-xs text-muted-foreground">{t(`reviewStep.${k}`)}</p>
              ))}
            </div>
          </div>
        );
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      {/* The trip's own look (app/globals.css, [data-trip]): the same page, in the colours and textures of its place. */}
      <div data-trip={tripId} data-feel={feel} className="trip-ground">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-10 pb-32 lg:pb-12 pt-[calc(var(--header-h)+1rem)] short:pt-[calc(var(--header-h)+0.5rem)]">
          {content()}
        </div>
      </div>
    </MotionConfig>
  );
}
