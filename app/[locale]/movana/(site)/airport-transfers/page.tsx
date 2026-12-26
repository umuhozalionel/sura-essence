"use client";

import React, { useState, useEffect, Suspense, useMemo } from "react";
import {
  ArrowRight, Sun, Moon, Zap, Timer, CloudRain, TrafficCone,
  AlertTriangle, Map, ChevronDown, ArrowUp
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { optimizedBg } from "@/lib/optimized-bg";
import { getIcon } from "@/lib/icons";
import { VEHICLES, destinationPrice, getDestination, holidayPricing, inHoliday, isOffered, todayInRwanda } from "@/lib/pricing";
import { useHolidayNote, usePricing } from "@/components/pricing-provider";
import { OPENWEATHER_KEY } from "@/lib/weather";
import { useIsClient } from "@/lib/use-is-client";

// Environment variables recommended for production
const API_KEY = OPENWEATHER_KEY;
const CITY = "Kigali";

// Prices and distances come from lib/pricing.ts (the route id is the destination id
// there). The words — destination names, durations, insights — come from
// messages/en.json + messages/fr.json (namespace "Transfers").
type Route = {
  id: string;
  icon: string;
  isMountainous: boolean;
  destination: string;
  duration: string;
  insight: string;
};
type Guarantee = { id: string; icon: string; title: string; description: string };

// Book buttons open the booking form on the Country tab, with a driver (the
// prices on this page include one). A route button also picks the destination.
/**
 * A Movana point-to-point transfer to a destination: an A to B ride with the
 * destination's name and coordinates as the drop-off. (Day trips with a driver
 * to a destination are SURA Iwacu's now, on /iwacu/reserve.)
 */
const transferHref = (destinationId: string, name: string, extra = "") => {
  const d = getDestination(destinationId);
  const q = new URLSearchParams({ tab: "city", serviceType: "inter_city", rideMode: "private" });
  if (d) {
    q.set("dropoff", name);
    q.set("dropoffLat", String(d.coords[0]));
    q.set("dropoffLon", String(d.coords[1]));
  }
  return `/movana/book?${q.toString()}${extra}`;
};
const TRANSFER_HREF = "/movana/book?tab=city&serviceType=inter_city&rideMode=private";

function TransfersContent() {
  const rates = usePricing();
  // These prices are for a trip today.
  const today = todayInRwanda();
  const pricing = holidayPricing([today], rates);
  const holidayNote = useHolidayNote();
  const t = useTranslations("Transfers");
  const tr = useTranslations("Transfers.routes");
  const format = useFormatter();
  const vehicleLabels = tr.raw("vehicleLabels") as Record<string, string>;
  const routes = tr.raw("items") as Route[];
  const guarantees = t.raw("guarantee.items") as Guarantee[];

  const isMounted = useIsClient();
  const [kigaliTime, setKigaliTime] = useState("");
  const [weatherStatus, setWeatherStatus] = useState<{ temp: number; condition: string } | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  
  const [rawRates, setRawRates] = useState<{ USD: number, EUR: number, GBP: number } | null>(null);
  const [amounts, setAmounts] = useState<Record<string, number | string>>({ USD: 1, EUR: 1, GBP: 1 });

  // Back to top scroll listener
  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollY > 500) {
        setShowScrollTop(true);
      } else {
        setShowScrollTop(false);
      }
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    async function fetchLiveUpdates() {
      try {
        const weatherRes = await fetch(`https://api.openweathermap.org/data/2.5/weather?q=${CITY}&units=metric&appid=${API_KEY}`);
        if (weatherRes.ok) {
           const weatherData = await weatherRes.json();
           setWeatherStatus({ temp: Math.round(weatherData.main.temp), condition: weatherData.weather[0].main });
        }

        const rateRes = await fetch('https://api.exchangerate-api.com/v4/latest/RWF');
        if (rateRes.ok) {
          const rateData = await rateRes.json();
          setRawRates({ USD: rateData.rates.USD, EUR: rateData.rates.EUR, GBP: rateData.rates.GBP });
        }
      } catch {
        setWeatherStatus({ temp: 24, condition: "Clear" }); 
      }
    }
    fetchLiveUpdates();
    const interval = setInterval(fetchLiveUpdates, 1800000); 
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const updateTime = () => {
      setKigaliTime(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Kigali', hour: '2-digit', minute: '2-digit', hour12: false
      }).format(new Date()));
    };
    updateTime();
    const timer = setInterval(updateTime, 60000);
    return () => clearInterval(timer);
  }, []);

  const triggerHaptic = () => { if (typeof window !== "undefined" && window.navigator.vibrate) window.navigator.vibrate(10); };

  const convertToRWF = (ratePerRWF: number, amount: number | string) => {
    if (!ratePerRWF || amount === "") return "---";
    return Math.round((1 / ratePerRWF) * (amount as number)).toLocaleString();
  };

  const handleAmountChange = (label: string, value: string) => {
    if (value === "") {
        setAmounts(prev => ({ ...prev, [label]: "" }));
        return;
    }
    const num = parseFloat(value);
    setAmounts(prev => ({ ...prev, [label]: isNaN(num) ? "" : num }));
  };

  const travelStatus = useMemo(() => {
    if (!kigaliTime) return { label: t("dashboard.statusLoading"), icon: Timer, color: "text-white/50" };
    const hour = parseInt(kigaliTime.split(":")[0]);
    if (hour >= 17 && hour < 18) return { label: t("dashboard.statusSunset"), icon: Sun, color: "text-primary" };
    if (hour >= 18 || hour < 5) return { label: t("dashboard.statusNight"), icon: Moon, color: "text-white/70" };
    return { label: t("dashboard.statusDay"), icon: Zap, color: "text-primary" };
  }, [kigaliTime, t]);

  const scrollToNextSection = () => {
    window.scrollTo({ top: window.innerHeight, behavior: 'smooth' });
  };

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className={`min-h-screen bg-background text-foreground transition-colors duration-300 selection:bg-primary/20 relative`}>
      {/* HERO SECTION */}
      <section className="relative pt-[calc(var(--header-h)+4rem)] pb-20 min-h-[90vh] flex items-center bg-foreground overflow-hidden">
        <div className="absolute inset-0 z-0 bg-cover bg-center opacity-30" style={{ backgroundImage: optimizedBg("/backgrounds/winding-road.jpg") }} />
        <div className="absolute inset-0 bg-gradient-to-r from-foreground/95 via-foreground/80 to-transparent" />

        <div className="relative z-10 max-w-[1400px] mx-auto px-6 md:px-10 w-full grid lg:grid-cols-2 gap-16 items-center">
          <div className="flex flex-col items-start gap-4">
            <div className="inline-flex items-center gap-3 py-2 px-4 bg-white/5 backdrop-blur-md text-secondary font-bold text-xs uppercase tracking-widest border border-white/10 rounded-2xl">
              <span className="w-2 h-2 rounded-full bg-success animate-pulse" />
              {t("badge")}
            </div>
            <h1 className="text-5xl md:text-7xl font-extrabold text-white leading-[0.95] tracking-tighter">
              {t("title")} <br/><span className="text-secondary">{t("titleHighlight")}</span>
            </h1>
            <p className="text-lg md:text-xl text-white/80 max-w-xl font-medium leading-relaxed border-l-2 border-secondary pl-6">
              {t("subtitle")}
            </p>
          </div>

          {/* DYNAMIC DASHBOARD WIDGET */}
          <div className="flex flex-col gap-6 lg:pl-10">
             <div className="flex items-center justify-between border-b border-white/20 pb-4">
                <span className="text-xs font-bold text-white/60 uppercase tracking-widest">{t("dashboard.title")}</span>
             </div>
             
             <div className="grid grid-cols-2 gap-8 border-b border-white/20 pb-6">
                <div className="space-y-1">
                   <span className="text-xs font-bold text-white/50 uppercase tracking-widest">{t("dashboard.localTime")}</span>
                   <p className="text-3xl font-extrabold text-white tabular-nums">
                     {isMounted ? kigaliTime : "--:--"}
                   </p>
                </div>
                <div className="space-y-1">
                   <span className="text-xs font-bold text-white/50 uppercase tracking-widest">{t("dashboard.weather")}</span>
                   <p className="text-3xl font-extrabold text-white">
                     {isMounted && weatherStatus ? `${weatherStatus.temp}°C` : "--°C"}
                   </p>
                </div>
             </div>

             <div className="space-y-4 border-b border-white/20 pb-6">
                <span className="text-xs font-bold text-secondary uppercase tracking-widest block">{t("dashboard.currencyTitle")}</span>
                <div className="grid grid-cols-3 gap-2">
                   {[
                      { label: "USD", symbol: "$", key: "USD" },
                      { label: "EUR", symbol: "€", key: "EUR" },
                      { label: "GBP", symbol: "£", key: "GBP" }
                   ].map((cur) => (
                      <div key={cur.key} className="bg-white/10 backdrop-blur-sm p-4 border border-white/10 rounded-2xl hover:bg-white/20 transition-colors">
                         <div className="flex items-center gap-2 mb-1">
                            <span className="text-white font-bold text-sm">{cur.symbol}</span>
                            <input 
                               type="number" 
                               value={amounts[cur.key as keyof typeof amounts]}
                               onChange={(e) => handleAmountChange(cur.key, e.target.value)}
                               className="bg-transparent border-none focus:ring-0 p-0 text-white font-bold text-lg w-full outline-none"
                               placeholder="0"
                            />
                         </div>
                         <div className="text-xs font-bold text-secondary tabular-nums">
                            {rawRates ? convertToRWF(rawRates[cur.key as keyof typeof rawRates], amounts[cur.key]) : "---"}
                         </div>
                      </div>
                   ))}
                </div>
             </div>

             <div className="flex items-center gap-3 py-3 px-4 bg-white/10 backdrop-blur-sm border border-white/10 rounded-2xl">
                <travelStatus.icon className={`w-5 h-5 ${travelStatus.color}`} />
                <span className="text-xs font-bold text-white uppercase tracking-widest">{travelStatus.label}</span>
             </div>

             <Link href={TRANSFER_HREF} onClick={triggerHaptic} className="h-16 mt-2 bg-primary hover:bg-secondary text-primary-foreground hover:text-secondary-foreground transition-all flex items-center justify-between px-8 rounded-2xl shadow-xl shadow-primary/20">
                <span className="text-sm font-bold uppercase tracking-widest">{t("dashboard.book")}</span>
                <ArrowRight className="w-5 h-5" />
             </Link>
          </div>
        </div>

        {/* SCROLL INDICATOR */}
        <div 
          onClick={scrollToNextSection}
          className="absolute bottom-8 left-1/2 transform -translate-x-1/2 flex flex-col items-center gap-2 cursor-pointer z-20 group hover:opacity-80 transition-opacity"
        >
          <span className="text-xs font-bold text-white/50 uppercase tracking-widest group-hover:text-white transition-colors"></span>
          <ChevronDown className="w-6 h-6 text-white/50 group-hover:text-white animate-bounce" />
        </div>
      </section>

      {/* ROUTE & PRICING BOARD */}
      <section className="py-24 md:py-32 px-6 md:px-10 max-w-[1400px] mx-auto relative z-20 flex flex-col gap-12">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-8">
           <div className="max-w-2xl border-l-4 border-secondary pl-6 flex flex-col gap-4">
              <h2 className="text-4xl md:text-5xl font-extrabold text-foreground tracking-tight transition-colors">{tr("title")}</h2>
              <p className="text-sm font-bold text-muted-foreground uppercase tracking-widest">{tr("subtitle")}</p>
           </div>
           
           {weatherStatus?.condition === "Rain" && (
             <div className="bg-destructive/10 text-destructive px-6 py-4 rounded-2xl flex items-center gap-4 shadow-lg border border-destructive/20">
                <AlertTriangle size={20} className="text-destructive" />
                <div className="flex flex-col">
                  <span className="text-xs font-bold uppercase tracking-widest text-destructive">{tr("advisoryTitle")}</span>
                  <span className="text-xs text-destructive/80">{tr("advisoryText")}</span>
                </div>
             </div>
           )}
        </div>

        <div className="flex flex-col gap-4">
        <div className="bg-card border border-border shadow-xl rounded-2xl overflow-hidden transition-colors duration-300">
          {/* Table Header */}
          <div className="hidden lg:grid grid-cols-12 gap-6 bg-muted border-b border-border px-10 py-5 transition-colors">
             <div className="col-span-3 text-xs font-bold text-muted-foreground uppercase tracking-widest">{tr("headerDestination")}</div>
             <div className="col-span-2 text-xs font-bold text-muted-foreground uppercase tracking-widest">{tr("headerDetails")}</div>
             <div className="col-span-6 text-xs font-bold text-muted-foreground uppercase tracking-widest text-center">{tr("headerVehicles")}</div>
             <div className="col-span-1 text-right text-xs font-bold text-muted-foreground uppercase tracking-widest">{tr("headerAction")}</div>
          </div>

          <div className="divide-y divide-border">
            {routes.map((route) => {
              const TerrainIcon = getIcon(route.icon);

              return (
                <div key={route.id} className="group hover:bg-muted/50 transition-colors duration-300 px-6 lg:px-10 py-8 grid lg:grid-cols-12 gap-6 lg:gap-6 items-center">

                  {/* Destination */}
                  <div className="lg:col-span-3 flex items-center gap-4">
                      <div className="w-14 h-14 rounded-full bg-muted group-hover:bg-background flex items-center justify-center transition-colors shrink-0">
                        <TerrainIcon className="w-6 h-6 text-primary" />
                      </div>
                      <div>
                        <h3 className="text-xl font-extrabold text-foreground tracking-tight mb-1">{route.destination}</h3>
                        <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground tracking-wide">
                            <span>{format.number(getDestination(route.id)?.km ?? 0)} km</span>
                            <span>•</span>
                            <span>{route.duration}</span>
                        </div>
                      </div>
                  </div>

                  {/* Terrain & Status */}
                  <div className="lg:col-span-2">
                      <div className="flex items-center gap-2 mb-2">
                        <TrafficCone size={14} className="text-primary shrink-0" />
                        <p className="text-sm font-bold text-foreground/90">{route.insight}</p>
                      </div>
                      {weatherStatus?.condition === "Rain" && route.isMountainous && (
                        <div className="flex items-center gap-2">
                          <CloudRain size={14} className="text-primary shrink-0" />
                          <p className="text-xs font-bold text-primary">{tr("suvRecommended")}</p>
                        </div>
                      )}
                  </div>

                  {/* Vehicle Pricing */}
                  <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {VEHICLES.filter((v) => isOffered(v.id, rates)).map((vehicle) => {
                        const VehicleIcon = getIcon(vehicle.icon);
                        return (
                        // Labels can run to two lines ("Standard Sedan"), so every cell
                        // reserves two lines and the prices stay on one row.
                        <div key={vehicle.id} className="flex flex-col items-center text-center px-1.5 py-2 rounded-2xl border border-transparent hover:border-border hover:bg-muted transition-colors">
                          <VehicleIcon size={18} className="text-muted-foreground mb-1 shrink-0" />
                          <span className="flex min-h-[2lh] items-center text-xs leading-tight font-bold text-muted-foreground uppercase tracking-wide mb-1 [overflow-wrap:anywhere]">{vehicleLabels[vehicle.id] ?? vehicle.id}</span>
                          <span className="block text-xs font-extrabold text-foreground tabular-nums whitespace-nowrap">{format.number(destinationPrice(route.id, vehicle.id, {}, pricing) ?? 0)}</span>
                        </div>
                        );
                      })}
                  </div>

                  {/* Action */}
                  <div className="lg:col-span-1 flex lg:justify-end">
                      <Link 
                        href={transferHref(route.id, route.destination)}
                        onClick={triggerHaptic}
                        aria-label={tr("bookRoute", { destination: route.destination })}
                        className="h-14 w-full lg:w-14 bg-muted hover:bg-primary rounded-2xl flex items-center justify-center text-foreground hover:text-primary-foreground transition-all"
                      >
                        <ArrowRight className="w-5 h-5 hover:translate-x-1 transition-transform" />
                      </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-xs font-semibold text-muted-foreground text-right">{tr("priceNote")}</p>
        {inHoliday(today, rates) && <p className="text-sm font-bold text-foreground text-right">{holidayNote}</p>}
        </div>

        <div className="flex justify-center">
            <Link href="/iwacu/kigali-tours" onClick={triggerHaptic} className="h-14 px-10 bg-foreground text-background hover:bg-primary hover:text-primary-foreground rounded-2xl transition-all flex items-center gap-3 shadow-lg">
                <span className="text-sm font-bold uppercase tracking-widest">{tr("seeAll")}</span>
                <ArrowRight size={18} />
            </Link>
        </div>
      </section>

      {/* SERVICE GUARANTEE */}
      <section className="py-24 md:py-32 bg-background border-t border-border transition-colors duration-300 relative overflow-hidden">
          <div className="absolute inset-0 bg-[url('/backgrounds/grid.png')] opacity-5" />
          <div className="max-w-[1400px] mx-auto px-6 md:px-10 grid lg:grid-cols-2 gap-16 items-center relative z-10">
            <div className="flex flex-col gap-10">
               <div className="flex flex-col items-start gap-4">
               <span className="text-primary text-xs font-bold uppercase tracking-widest block">{t("guarantee.badge")}</span>
               <h2 className="text-4xl md:text-5xl font-extrabold text-foreground tracking-tight leading-tight whitespace-pre-line">
                  {t("guarantee.title")}
               </h2>
               </div>

               <div className="flex flex-col gap-8">
                  {guarantees.map((item) => {
                    const Icon = getIcon(item.icon);
                    return (
                    <div key={item.id} className="flex gap-5 group">
                       <div className="w-14 h-14 rounded-2xl bg-muted border border-border flex items-center justify-center shrink-0 group-hover:bg-primary group-hover:border-primary transition-all">
                          <Icon className="w-6 h-6 text-primary group-hover:text-primary-foreground" />
                       </div>
                       <div className="max-w-md">
                          <h3 className="text-lg font-bold text-foreground mb-1">{item.title}</h3>
                          <p className="text-sm text-muted-foreground leading-relaxed font-medium">{item.description}</p>
                       </div>
                    </div>
                    );
                  })}
               </div>
            </div>

            <div className="bg-secondary p-6 md:p-14 shadow-2xl relative rounded-2xl">
               <div className="absolute top-0 right-0 p-8 opacity-10"><Map size={100} className="text-secondary-foreground" /></div>
               <h3 className="text-3xl md:text-4xl font-extrabold text-secondary-foreground mb-4 tracking-tight whitespace-pre-line">{t("guarantee.advisoryTitle")}</h3>
               <p className="text-secondary-foreground/90 text-md mb-8 font-medium leading-relaxed max-w-sm">
                  {t.rich("guarantee.advisoryText", {
                    suv: (chunks) => <strong className="bg-background text-foreground px-2 py-0.5 rounded-2xl text-sm mx-1">{chunks}</strong>,
                  })}
               </p>
               <Link href={transferHref("akagera", routes.find((r) => r.id === "akagera")?.destination ?? "Akagera", "&vehicle=suv")} onClick={triggerHaptic} className="h-14 w-full bg-primary rounded-2xl text-primary-foreground font-bold uppercase text-sm tracking-widest hover:bg-foreground transition-all flex items-center justify-center gap-3">
                  {t("guarantee.advisoryCta")} <ArrowRight size={18} />
               </Link>
            </div>
          </div>
      </section>

      {/* BACK TO TOP BUTTON */}
      <button
        onClick={scrollToTop}
        className={`fixed bottom-8 right-8 z-50 p-4 bg-primary text-primary-foreground rounded-2xl shadow-lg shadow-primary/20 hover:bg-secondary hover:text-secondary-foreground transition-all duration-300 transform ${showScrollTop ? 'translate-y-0 opacity-100' : 'translate-y-10 opacity-0 pointer-events-none'}`}
        aria-label={t("backToTop")}
      >
        <ArrowUp className="w-5 h-5" />
      </button>
    </div>
  );
}

export default function TransfersPage() {
  const t = useTranslations("Transfers");
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-background flex items-center justify-center text-primary font-bold uppercase tracking-widest text-sm">
        {t("loading")}
      </div>
    }>
      <TransfersContent />
    </Suspense>
  );
}
