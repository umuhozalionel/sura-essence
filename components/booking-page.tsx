"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useState, useSyncExternalStore, type PointerEvent } from "react";
import BookingForm, { type MapRoute } from "@/components/booking-form";
import { ArrowLeft, Banknote, MapPin, MessageCircle } from "lucide-react";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "framer-motion";
import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { BrandLogo } from "@/components/chrome/brand-logo";
import { PHOTOS } from "@/lib/brands/photos";
import type { BookingBrand } from "@/lib/types";
import type { ReservableExperience } from "@/lib/cms/site-data";

/**
 * The booking page, for both brands: /movana/book (rides, transfers, car hire,
 * corporate) and /iwacu/reserve (tours, trips, packages, custom itineraries).
 *
 * Laptops: the brand's photo fills the window and moves a little with the mouse.
 * The form is a sheet of frosted glass over it, edge to edge on the left. On the
 * right is the photo with a short guide, and from the Route & time step the map.
 * Phones: a plain page, with the photo above the first step and the map right
 * under the places. Distance, drive time and price are always under the map.
 *
 * No words sit straight on the photo, so any picture works.
 * Words: Book (Movana) or Reserve (Iwacu). Photos: lib/brands/photos.ts.
 */
const FRAME: Record<BookingBrand, { messages: "Book" | "Reserve"; home: string; photo: string }> = {
  movana: { messages: "Book", home: "/movana", photo: PHOTOS.movanaBooking },
  iwacu: { messages: "Reserve", home: "/iwacu", photo: PHOTOS.iwacuBooking },
};

/** Frosted glass, laptops only. Secondary words are darker on it, to stay readable over any photo. */
const GLASS =
  "lg:border-white/60 lg:bg-white/85 lg:backdrop-blur-xl lg:backdrop-saturate-150 lg:[--color-muted-foreground:#444A56]";

/** How far the photo moves from the middle, in px. Its extra edge (lg:-inset-6, 21px or more) must stay larger. */
const DRIFT = 16;
const SPRING = { stiffness: 60, damping: 20 };

/** One picture for each point of the short guide ("how" in the messages). */
const GUIDE_ICONS = [MapPin, Banknote, MessageCircle];

/** Tailwind's lg: the map is beside the form from here, and under the places below it. */
const LAPTOP = "(min-width: 1024px)";
function subscribeLaptop(onChange: () => void) {
  const media = window.matchMedia(LAPTOP);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
const useIsLaptop = () => useSyncExternalStore(subscribeLaptop, () => window.matchMedia(LAPTOP).matches, () => false);

function MapPlaceholder() {
  const t = useTranslations("Book");

  return (
    <div className="flex size-full animate-pulse items-center justify-center bg-muted">
      <span className="text-sm font-bold text-muted-foreground">{t("loadingMap")}</span>
    </div>
  );
}

const MapWidget = dynamic(() => import("@/components/ui/map-widget"), {
  ssr: false,
  loading: () => <MapPlaceholder />,
});

export function BookingPage({ brand, experiences }: { brand: BookingBrand; experiences?: ReservableExperience[] }) {
  const frame = FRAME[brand];
  const t = useTranslations(frame.messages);
  const tForm = useTranslations("BookingForm");
  const format = useFormatter();
  const laptop = useIsLaptop();

  // The places, the measured road and the price, from the form: the map never works out its own.
  const [route, setRoute] = useState<MapRoute>({ pickup: null, stops: [], dropoff: null, road: null, step: 0, total: null });
  const { road, step, total } = route;
  const hasPlace = Boolean(route.pickup ?? route.dropoff ?? route.stops[0]);
  const minutes = road ? Math.max(5, Math.round(road.minutes / 5) * 5) : 0;
  const duration = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;

  // The mouse, from -1 to 1 across the window, and the soft light that follows it.
  const still = useReducedMotion();
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const photoX = useSpring(useTransform(mouseX, [-1, 1], [DRIFT, -DRIFT]), SPRING);
  const photoY = useSpring(useTransform(mouseY, [-1, 1], [DRIFT, -DRIFT]), SPRING);
  const lightX = useSpring(useTransform(mouseX, [-1, 1], ["0vw", "100vw"]), SPRING);
  const lightY = useSpring(useTransform(mouseY, [-1, 1], ["0vh", "100vh"]), SPRING);

  function followMouse(e: PointerEvent) {
    if (still || e.pointerType !== "mouse" || !laptop) return;
    mouseX.set((e.clientX / window.innerWidth) * 2 - 1);
    mouseY.set((e.clientY / window.innerHeight) * 2 - 1);
  }

  const facts = road && [
    { label: t("distance"), value: `${format.number(road.km, { maximumFractionDigits: 1 })} km` },
    { label: t("estTime"), value: duration },
    ...(total === null ? [] : [{ label: t("price"), value: `${format.number(total)} ${tForm("currency")}` }]),
  ];

  // The map, with the figures under it, so nothing covers the road.
  const map = (
    <div className="flex size-full flex-col">
      <div className="relative isolate min-h-0 flex-1 bg-muted">
        <MapWidget pickupCoords={route.pickup} stopCoords={route.stops} dropoffCoords={route.dropoff} routeCoords={road?.line} dragging={laptop} />
      </div>
      {facts && (
        <dl className="flex shrink-0 justify-between gap-3 border-t border-border bg-card px-4 py-3 text-foreground lg:px-8 lg:py-4 short:px-6 short:py-3">
          {facts.map((x) => (
            <div key={x.label} className="min-w-0">
              <dt className="text-sm font-semibold leading-tight text-foreground/80">{x.label}</dt>
              <dd className="mt-0.5 whitespace-nowrap text-base font-extrabold leading-tight sm:text-xl lg:text-2xl">{x.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );

  return (
    <div
      onPointerMove={followMouse}
      className="grid min-h-dvh grid-cols-1 grid-rows-[auto_auto_1fr] bg-card lg:grid-cols-2 lg:grid-rows-1 lg:bg-muted xl:grid-cols-[11fr_9fr] short:grid-cols-[3fr_2fr]"
    >
      {/* The form, as tall as it needs: the page scrolls. */}
      <div className={`contents lg:z-10 lg:flex lg:min-w-0 lg:flex-col lg:border-r ${GLASS}`}>
        <div className="flex items-center justify-between px-4 py-1 sm:px-10 sm:py-4 short:px-6 short:py-1">
          <Link href={frame.home} className="-ml-3 inline-flex min-h-12 items-center gap-2 rounded-full px-3 text-sm font-extrabold text-foreground transition-colors hover:bg-muted/60 short:min-h-10">
            <ArrowLeft className="size-4" aria-hidden="true" /> {t("back")}
          </Link>
          <span className="[&_img]:object-right"><BrandLogo brand={brand} tone="dark" preload /></span>
        </div>
        <div className="order-3 min-w-0 flex-1 lg:order-none">
          <h1 className="sr-only">{t("title")}</h1>
          <BookingForm
            onRouteUpdate={setRoute}
            brand={brand}
            experiences={experiences}
            map={!laptop && hasPlace && <div className="h-80 overflow-hidden rounded-2xl border border-border sm:h-96">{map}</div>}
          />
        </div>
      </div>

      {/* The photo, then the map. Phones: the photo, on the first step only. */}
      <div className={`relative order-2 h-24 overflow-hidden sm:h-64 lg:sticky lg:top-0 lg:order-none lg:flex lg:h-dvh lg:flex-col lg:overflow-visible ${step > 0 ? "max-lg:hidden" : ""}`}>
        <motion.div style={{ x: photoX, y: photoY }} className="absolute inset-0 lg:fixed lg:-inset-6">
          <Image src={frame.photo} alt="" fill preload sizes="(min-width: 1024px) 75vw, 100vw" className="object-cover" />
        </motion.div>
        <motion.div aria-hidden="true" style={{ x: lightX, y: lightY }} className="pointer-events-none fixed left-0 top-0 hidden lg:block">
          <div className="size-[44rem] -translate-x-1/2 -translate-y-1/2 bg-[radial-gradient(closest-side,rgb(255_255_255/0.45),transparent)]" />
        </motion.div>

        {/* The booking guide stays on top, above the photo and then the map (Lionel, 27 Dec 2026). */}
        <ol className={`relative hidden shrink-0 grid-cols-3 gap-3 px-8 py-5 text-foreground lg:grid lg:border-b short:px-6 short:py-3 ${GLASS}`}>
          {(t.raw("how") as { title: string; text: string }[]).map(({ title, text }, i, all) => {
            const Icon = GUIDE_ICONS[i];
            return (
              <li key={i} className="min-w-0">
                {/* The line leads from one point to the next. */}
                <span aria-hidden="true" className="flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"><Icon className="size-[1.125rem]" /></span>
                  {i < all.length - 1 && <span className="h-0.5 flex-1 rounded-full bg-primary/20" />}
                </span>
                <span className="mt-2 block text-sm font-extrabold leading-tight">{title}</span>
                <span className="mt-0.5 block text-sm leading-tight text-foreground/80">{text}</span>
              </li>
            );
          })}
        </ol>
        {laptop && (hasPlace || step > 0) && <div className="relative min-h-0 flex-1">{map}</div>}
      </div>
    </div>
  );
}
