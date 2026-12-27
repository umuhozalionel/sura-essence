"use client";

/**
 * Searching for a place in Rwanda: shared by the booking forms (OSMInput in
 * booking-form.tsx) and the quick quote on the Movana home. Words are in
 * messages/*.json under BookingForm.places.
 */
import React, { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { kmFromKigali, placeAt, searchPlaces, sharedName, type FoundPlace } from "@/lib/places";
import { inRwanda, type Point } from "@/lib/road";

export type PlaceSearch = { places: FoundPlace[]; status: "idle" | "loading" | "found" | "none" | "unavailable" };

const NOTHING: FoundPlace[] = [];

/** Places for what is typed, a moment after the last key. `active` false: no search (a place is already chosen). */
export function usePlaceSearch(query: string, active: boolean): PlaceSearch {
  const text = query.trim();
  const wanted = active && text.length >= 3;
  const [result, setResult] = useState<{ text: string; places: FoundPlace[]; failed: boolean } | null>(null);

  useEffect(() => {
    if (!wanted) return;
    // Aborted when more is typed, so a slow answer can't replace a newer one.
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchPlaces(text, controller.signal).then(
        (places) => { if (!controller.signal.aborted) setResult({ text, places, failed: false }); },
        () => { if (!controller.signal.aborted) setResult({ text, places: [], failed: true }); },
      );
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, wanted]);

  if (!wanted) return { places: NOTHING, status: "idle" };
  if (result?.text !== text) return { places: NOTHING, status: "loading" };
  return { places: result.places, status: result.failed ? "unavailable" : result.places.length ? "found" : "none" };
}

/** How a place is written everywhere: "Mushubati, Rutsiro District". */
export function usePlaceName() {
  const t = useTranslations("BookingForm.places");
  const where = useCallback(
    (p: Pick<FoundPlace, "district" | "near" | "sector">) =>
      [p.sector, p.district ? t("inDistrict", { name: p.district }) : t("near", { town: p.near })].filter(Boolean).join(", "),
    [t],
  );
  const full = useCallback((p: FoundPlace) => (p.district || p.sector || p.near !== p.name ? `${p.name}, ${where(p)}` : p.name), [where]);
  return { where, full };
}

/** The list under a place field. Rows are at least 48 px tall, for thumbs. */
export function PlaceOptions({ id, label, search, active, onPick }: {
  id: string;
  label: string;
  search: PlaceSearch;
  /** The row the arrow keys are on, or -1. */
  active: number;
  onPick: (place: FoundPlace) => void;
}) {
  const t = useTranslations("BookingForm.places");
  const { where } = usePlaceName();
  const shared = sharedName(search.places);

  return (
    <div className="absolute left-0 top-full z-50 mt-1 w-full overflow-hidden rounded-xl border border-border bg-card shadow-xl shadow-black/10">
      {shared && (
        <p className="border-b border-border bg-primary/5 px-3 py-2.5 text-sm font-extrabold text-foreground">
          {t("which", { name: shared })}
          <span className="block text-sm font-semibold text-foreground/80">{t("whichHint")}</span>
        </p>
      )}
      {search.status === "none" || search.status === "unavailable" ? (
        <p role="status" className="px-3 py-3 text-sm font-medium text-foreground/80">{t(search.status)}</p>
      ) : (
        <ul id={id} role="listbox" aria-label={label} className="max-h-72 overflow-y-auto overscroll-contain p-1">
          {search.places.map((p, i) => {
            const km = kmFromKigali(p.coords);
            return (
              <li
                key={`${p.name}-${p.coords.join()}`}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                // Before the field loses focus, so the list is still there.
                onMouseDown={(e) => { e.preventDefault(); onPick(p); }}
                className={`min-h-12 cursor-pointer rounded-lg px-3 py-2 transition-colors hover:bg-primary/5 ${i === active ? "bg-primary/10" : ""}`}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 text-sm font-bold text-foreground [overflow-wrap:anywhere]">{p.name}</span>
                  {p.kind !== "other" && <span className="shrink-0 text-sm font-semibold text-foreground/80">{t(`kinds.${p.kind}`)}</span>}
                </span>
                <span className="flex items-baseline justify-between gap-3 text-sm font-semibold">
                  <span className="text-primary">{where(p)}</span>
                  {km > 25 && <span className="shrink-0 text-muted-foreground">{t("fromKigali", { km })}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Arrow keys, Enter and Escape for a place field. */
export function usePlaceKeys(search: PlaceSearch, open: boolean, onPick: (place: FoundPlace) => void, onClose: () => void) {
  const [at, setAt] = useState<{ places: FoundPlace[]; i: number }>({ places: NOTHING, i: -1 });
  const active = open && at.places === search.places ? at.i : -1;
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open || !search.places.length) return;
    const n = search.places.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAt({ places: search.places, i: e.key === "ArrowDown" ? (active + 1) % n : (active <= 0 ? n : active) - 1 });
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      onPick(search.places[active]);
    } else if (e.key === "Escape") onClose();
  };
  return { active, onKeyDown };
}

export type { FoundPlace, Point };

/**
 * Browser Geolocation + the name of the place there (lib/places.ts).
 * Returns a `locate` callback that calls `onSuccess` with coords and name,
 * plus a loading flag and any user-visible error.
 */
export function useGeolocation() {
  const t = useTranslations("BookingForm");
  const te = useTranslations("BookingForm.errors");
  const { full } = usePlaceName();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError]         = useState<string | null>(null);

  const locate = useCallback(
    (onSuccess: (coords: Point, name: string) => void) => {
      if (!navigator.geolocation) {
        setError(te("geolocationUnsupported"));
        return;
      }
      setIsLoading(true);
      setError(null);

      navigator.geolocation.getCurrentPosition(
        async ({ coords }) => {
          const here: Point = [coords.latitude, coords.longitude];
          if (!inRwanda(here)) {
            setError(te("outsideRwanda"));
          } else {
            // The position is real even when the map has no name for it.
            const found = await placeAt(here).catch(() => null);
            onSuccess(here, found ? full(found) : t("currentLocation"));
          }
          setIsLoading(false);
        },
        (err) => {
          setError(te(err.code === err.PERMISSION_DENIED ? "locationDenied" : "locationFailed"));
          setIsLoading(false);
        },
        // Without a limit, a device that never finds itself would keep the spinner turning.
        { enableHighAccuracy: true, timeout: 15_000 },
      );
    },
    [t, te, full]
  );

  return { locate, isLoading, error };
}
