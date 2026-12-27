"use client";

import { useId, useState } from "react";
import { ArrowRight, Check, Minus, Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { getIcon } from "@/lib/icons";
import { usePricing } from "@/components/pricing-provider";
import { mostPeople, smallestCarFor, type RideArea, type RideNeed } from "@/lib/booking-request";
import { HIRE_HOUR_OPTIONS, SELF_DRIVE_CAUTION_RWF } from "@/lib/pricing";

/*
 * The card on the SURA Movana home: what kind of ride (Private: a private ride, a car
 * with our driver, or self-drive), what happens if you pick it, Kigali or not, and how many people. "Book a ride" opens /movana/book with those
 * answers filled in; places, times and the price are asked there. Names come from
 * BookingForm, so both pages use the same words; the explanations are Brands.movana.home.ride.
 */

type Choice = "airport" | "cab" | "private";
const CHOICES: readonly { id: Choice; icon: string }[] = [
  { id: "airport", icon: "plane" },
  { id: "cab", icon: "car" },
  { id: "private", icon: "route" },
];
/** Under Private: a private ride, a car with our driver, or self-drive. */
const PRIVATE = ["private", "hourly", "self"] as const;
const QUERY: Record<RideNeed, Record<string, string>> = {
  airport: { tab: "city", serviceType: "airport" },
  cab: { tab: "city", serviceType: "inter_city", rideMode: "cab" },
  private: { tab: "city", serviceType: "inter_city", rideMode: "private" },
  hourly: { tab: "hourly", driver: "with" },
  self: { tab: "hourly", driver: "self" },
};
const AREAS: readonly RideArea[] = ["kigali", "country"];

const focusRing = "has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-primary/30";

export function RidePicker() {
  const t = useTranslations("Brands.movana.home.ride");
  const tForm = useTranslations("BookingForm");
  const format = useFormatter();
  const pricing = usePricing();
  const id = useId();

  const [choice, setChoice] = useState<Choice>("cab");
  const [kind, setKind] = useState<(typeof PRIVATE)[number]>("private");
  const need: RideNeed = choice === "private" ? kind : choice;
  const [area, setArea] = useState<RideArea | null>(null);
  const [asked, setAsked] = useState(1);

  // A cab or a self-drive car takes fewer people than a coach.
  const max = mostPeople(need, pricing);
  const people = Math.min(asked, max);

  const names: Record<Choice, string> = {
    airport: (tForm.raw("serviceTypes") as { id: string; label: string }[]).find((x) => x.id === "airport")?.label ?? "",
    cab: tForm("rideMode.cab"),
    private: tForm("rideMode.private"),
  };
  const numbers = {
    km: pricing.outOfTown.taxiMaxKm,
    hours: pricing.hourly.minBilledHours,
    min: HIRE_HOUR_OPTIONS[0],
    max: HIRE_HOUR_OPTIONS[HIRE_HOUR_OPTIONS.length - 1],
    caution: format.number(SELF_DRIVE_CAUTION_RWF),
  };

  const query = new URLSearchParams({
    ...QUERY[need],
    vehicle: smallestCarFor(need, people, pricing),
    passengers: String(people),
    ...(area && { area }),
    // We pick the car for a cab, so its form opens on the places. The others choose their car first.
    ...(need === "cab" && area && { step: "route" }),
  });

  return (
    <div data-ride-picker className="flex w-full flex-col gap-4 rounded-2xl border border-border bg-card p-4 text-foreground shadow-[0_20px_50px_rgba(0,0,0,0.15)] sm:p-5 short:gap-3">
      <div>
        <h2 className="text-xl font-extrabold tracking-[-0.01em]">{t("title")}</h2>
        <p className="mt-1 text-sm font-medium text-foreground/80">{t("subtitle")}</p>
      </div>

      <fieldset>
        <legend className="sr-only">{t("types")}</legend>
        <div className="grid grid-cols-3 gap-2">
          {CHOICES.map(({ id: value, icon }) => {
            const Icon = getIcon(icon);
            return (
              <label
                key={value}
                className={`relative flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border px-1 py-2 text-center text-sm font-extrabold leading-tight transition-colors ${focusRing} ${
                  choice === value ? "border-primary bg-primary/5 text-primary ring-1 ring-primary/20" : "border-border bg-card text-foreground/80 hover:border-muted-foreground/40"
                }`}
              >
                <input
                  type="radio" name={`${id}-need`} value={value} checked={choice === value} onChange={() => setChoice(value)}
                  aria-describedby={`${id}-${value}`} className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
                <Icon className="size-5" aria-hidden="true" />
                {names[value]}
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* From tablets up, the explanations share one cell, so the card keeps its height when the choice changes. */}
      <div className="grid rounded-xl bg-muted/60 p-4 short:py-3">
        {CHOICES.map(({ id: value }) => (
          <div key={value} id={`${id}-${value}`} className={`[grid-area:1/1] ${choice === value ? "" : "hidden sm:invisible sm:block"}`}>
            {value === "private" ? (
              <fieldset>
                <legend className="sr-only">{t("privateTypes")}</legend>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
                  {PRIVATE.map((x) => (
                    <label
                      key={x}
                      className={`relative flex min-h-11 cursor-pointer items-center justify-center rounded-md border px-1 text-center text-sm font-extrabold leading-tight transition-colors sm:min-h-9 ${focusRing} ${
                        kind === x ? "border-primary/30 bg-card text-primary shadow-sm" : "border-transparent text-foreground/80 hover:text-foreground"
                      }`}
                    >
                      <input
                        type="radio" name={`${id}-kind`} value={x} checked={kind === x} onChange={() => setKind(x)}
                        className="absolute inset-0 size-full cursor-pointer opacity-0"
                      />
                      {t(`names.${x}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <p className="text-sm font-extrabold">{t("about", { type: names[value] })}</p>
            )}
            <ul className="mt-2 space-y-1.5 text-sm font-medium short:mt-1.5 short:space-y-1">
              {[0, 1, 2].map((i) => (
                <li key={i} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>{t(`${value === "private" ? kind : value}.${i}`, numbers)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-[3fr_2fr]">
        <fieldset className="min-w-0">
          <legend className="mb-2 flex items-center gap-2 text-sm font-bold short:mb-1.5">
            {tForm("area.label")}
            {!area && <span className="rounded-full bg-secondary/20 px-2.5 text-sm font-extrabold">{tForm("area.choose")}</span>}
          </legend>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted/70 p-1">
            {AREAS.map((value) => (
              <label
                key={value}
                className={`relative flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-lg border px-1 py-1 text-center text-sm leading-tight transition-colors ${focusRing} ${
                  area === value ? "border-primary/30 bg-card text-primary shadow-sm" : `${area ? "border-transparent" : "border-border bg-card"} text-foreground/80 hover:text-foreground`
                }`}
              >
                <input
                  type="radio" name={`${id}-area`} value={value} checked={area === value} onChange={() => setArea(value)}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
                <span className="flex items-center gap-1.5 font-extrabold">
                  {!area && <span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border-2 border-muted-foreground/60" />}
                  {tForm(`area.${value}`)}
                </span>
                <span className="font-medium">{tForm(`area.${value}Hint`)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div role="group" aria-labelledby={`${id}-people`}>
          <p className="mb-2 flex items-baseline justify-between gap-2 text-sm short:mb-1.5">
            <span id={`${id}-people`} className="font-bold">{t("people")}</span>
            <span className="shrink-0 font-medium text-foreground/80">{t("peopleMax", { max })}</span>
          </p>
          <div className="flex h-14 items-center overflow-hidden rounded-xl border border-border">
            <button
              type="button" aria-label={t("fewer")} disabled={people <= 1} onClick={() => setAsked(people - 1)}
              className="flex h-full w-12 items-center justify-center border-r border-border transition-colors hover:bg-muted/40 disabled:opacity-30"
            >
              <Minus className="size-4" aria-hidden="true" />
            </button>
            <output aria-live="polite" className="flex-1 text-center text-base font-extrabold tabular-nums">{people}</output>
            <button
              type="button" aria-label={t("more")} disabled={people >= max} onClick={() => setAsked(people + 1)}
              className="flex h-full w-12 items-center justify-center border-l border-border transition-colors hover:bg-muted/40 disabled:opacity-30"
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Phones: the button stays at the bottom of the screen while the card is in view. */}
      <Link
        href={`/movana/book?${query}`}
        className="sticky bottom-3 z-10 flex h-14 w-full items-center justify-center gap-3 rounded-xl bg-primary px-6 text-sm font-extrabold text-white transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 max-lg:shadow-lg max-lg:shadow-black/30 lg:static short:h-12"
      >
        {t("book")} <ArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
