import type { Metadata } from "next";
import Image from "next/image";
import { ArrowRight } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { PHOTOS } from "@/lib/brands/photos";
import { getIcon } from "@/lib/icons";
import PricingSection from "@/components/pricing-section";
import { LeadMagnet } from "@/components/lead-magnet";
import { RidePicker } from "@/components/ride-picker";
import { Testimonials } from "@/components/testimonials";

/*
 * The SURA Movana home: the brand line and a short card that explains each kind of ride
 * (it opens /movana/book with the choices filled in), one card per Movana page, the fleet and rates, the arrival guide and guest stories.
 */

// Card order, link and icon. Words: Brands.movana.nav.<id> and Brands.movana.home.cards.<id>.
const CARDS = [
  { id: "book", href: "/movana/book", icon: "car" },
  { id: "airportTransfers", href: "/movana/airport-transfers", icon: "plane" },
  { id: "driverHire", href: "/movana/driver-hire", icon: "users" },
  { id: "fleet", href: "/movana/fleet", icon: "banknote" },
  { id: "tripAlerts", href: "/movana/trip-alerts", icon: "alertTriangle" },
] as const;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Brands.movana" });
  // The layout's template would add " · SURA Movana" to a plain title; the home page is the brand itself.
  return { title: { absolute: `SURA Movana · ${t("tagline")}` }, description: t("footer.description") };
}

export default async function MovanaHomePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Brands.movana");

  return (
    <>
      {/* A full-screen photo under the transparent header. The ride card fits a laptop window without scrolling. */}
      <section className="relative z-10 flex min-h-svh flex-col justify-center bg-foreground text-white pt-[calc(var(--header-h)+1rem)] pb-6 md:pt-[calc(var(--header-h)+1.5rem)] md:pb-12 short:pt-[calc(var(--header-h)+0.5rem)] short:pb-6">
        <div aria-hidden="true" className="absolute inset-0 overflow-hidden">
          <Image src={PHOTOS.movanaHome} alt="" fill preload sizes="100vw" className="object-cover" />
          <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/35 to-black/25" />
        </div>
        <div className="relative w-full max-w-[1400px] mx-auto px-4 md:px-10 grid gap-5 md:gap-8 lg:grid-cols-2 lg:gap-12 lg:items-center">
          <div className="flex min-w-0 flex-col gap-4 md:gap-6">
            {/* Phones: only the headline, so the choices show without scrolling. */}
            <span className="hidden sm:block text-xs font-extrabold uppercase tracking-widest text-secondary">{t("home.eyebrow")}</span>
            <h1 className="font-display text-3xl sm:text-4xl md:text-5xl short:text-4xl font-medium tracking-[-0.01em] leading-[1.05] max-w-4xl">{t("home.title")}</h1>
            <p className="hidden sm:block text-base md:text-lg text-white/90 max-w-2xl">{t("home.intro")}</p>
          </div>
          <RidePicker />
        </div>
      </section>

      <section className="py-24 md:py-32">
        <ul className="max-w-[1400px] mx-auto px-6 md:px-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {CARDS.map((card) => {
            const Icon = getIcon(card.icon);
            return (
              <li key={card.id}>
                <Link
                  href={card.href}
                  className="group flex h-full min-h-12 flex-col gap-4 rounded-2xl border border-border bg-card p-6 hover:border-primary transition-colors"
                >
                  <Icon className="w-6 h-6 text-primary" aria-hidden="true" />
                  <span className="text-base font-extrabold text-foreground">{t(`nav.${card.id}`)}</span>
                  <span className="text-sm text-muted-foreground">{t(`home.cards.${card.id}`)}</span>
                  <ArrowRight className="mt-auto w-5 h-5 text-primary transition-transform group-hover:translate-x-1" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <PricingSection />
      {/* The arrival guide starts flush (pt-0), so it gets the gap here. */}
      <div className="pt-12 md:pt-16">
        <LeadMagnet />
      </div>
      <Testimonials />
    </>
  );
}
