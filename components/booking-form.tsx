"use client";

import React, {
  Suspense,
  useState,
  useEffect,
  useMemo,
  useCallback,
} from "react";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/i18n/navigation";
import { BookingRequestForm, type RequestKind } from "@/components/booking-requests";
import { EMPTY_REQUEST, PHONE, bookingRef, confirmationHref, saveBooking } from "@/components/booking-submit";
import type { ReservableExperience } from "@/lib/cms/site-data";
import type { BookingBrand } from "@/lib/types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MapPin,
  Clock,
  ArrowLeft,
  ArrowRight,
  Navigation,
  Loader2,
  Calendar,
  Crosshair,
  Users,
  CheckCircle2,
  Search,
  Phone,
  User,
  Repeat2,
  Hash,
  MessageSquare,
  Plus,
  Minus,
  ChevronDown,
  ChevronUp,
  Hotel,
  Map as MapIcon,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useFormatter, useTranslations } from "next-intl";
import {
  DESTINATIONS,
  HIRE_HOUR_OPTIONS,
  VEHICLES,
  isOffered,
  SELF_DRIVE_CAUTION_RWF,
  destinationPrice,
  getVehicle,
  priceNoteKind,
  type CityRideMode,
  type PriceNoteKind,
  type PricingConfig,
  type Quote,
  cabReaches,
} from "@/lib/pricing";
import { useHolidayNote, usePricingState } from "@/components/pricing-provider";
import { PlaceOptions, usePlaceKeys, useGeolocation, usePlaceName, usePlaceSearch, type PlaceSearch } from "@/components/place-search";
import { AIRPORT_PLACE, type FoundPlace } from "@/lib/places";
import { mapLink, type Road } from "@/lib/road";
import { useRoad } from "@/lib/use-road";
import {
  areaOf, carDaysNote, isPast, nowInRwanda, hasHolidayPrice, hireLeavesKigali, lateDeparture, lateReturn, mostPeople, smallestCarFor, suggestedVehicle,
  noPriceReason,
  quoteRequest,
  roadPoints,
  usesRoad,
  type BookingRequest,
  type Place,
  type PricingFields,
  type RideArea,
  type Schedule,
} from "@/lib/booking-request";
import { useSiteContact } from "@/components/site-settings-provider";
import { whatsAppHref } from "@/lib/cms/site-settings";

/* ─────────────────────────────────────────────────────────
   TYPES
───────────────────────────────────────────────────────── */

/** Tabs that book a car (the booking steps); the request tabs have forms of their own (components/booking-requests.tsx). */
type CarTabId = "city" | "hourly" | "tour" | "country";
type TabId = CarTabId | RequestKind;
/** What the City tab offers: Airport and A to B, both transfers. */
type CityServiceId = "airport" | "inter_city";
type TransferServiceId = CityServiceId;

/**
 * Each brand's tabs, in order. SURA Movana: rides and transfers, car hire ("hourly":
 * we drive you, or you drive) and corporate requests. SURA Iwacu: Kigali tours, trips to a destination,
 * experience packages and custom itineraries.
 */
const BRAND_TABS: Record<BookingBrand, readonly TabId[]> = {
  movana: ["city", "hourly", "corporate"],
  iwacu: ["tour", "package", "custom_itinerary"],
};
const isRequestTab = (tab: TabId): tab is RequestKind =>
  tab === "corporate" || tab === "package" || tab === "custom_itinerary";
/** The brand's first car tab: what a request tab's car form falls back on. */
const firstCarTab = (brand: BookingBrand) => BRAND_TABS[brand].find((x) => !isRequestTab(x)) as CarTabId;

/** A destination from lib/pricing.ts, with its name from the messages. */
interface RwandaSite {
  id: string;
  coords: [number, number]; // [lat, lon]
  title: string;
  region: string;
}

/** A tour venue from the Tours page (messages: Tours.collections[].venues[]). */
interface TourVenue {
  id: string;
  title: string;
  location: string;
}

/** Words for a vehicle class (messages: BookingForm.vehicles.<id>). */
interface VehicleLabel {
  name: string;
  models: string;
  comfort: string;
}

type Coords = [number, number];

/** An extra stop. The id keeps each stop's input in place when another is removed. */
interface Stop extends Place {
  id: number;
}

interface LuggageOption {
  id: string;
  /** An emoji rendered next to the label, not a lucide icon name. */
  icon: string;
  label: string;
}

interface ServiceTypeOption {
  /** "city_tour" only names tours in the WhatsApp message. */
  id: CityServiceId | "city_tour";
  icon: string;
  label: string;
}

interface TabOption {
  id: TabId;
  label: string;
}

/* ── Form state ───────────────────────────────────────────
   Each service has its own state shape, so a field that one service doesn't
   use (luggage on an hourly hire, a drop-off on a tour) can't be filled in,
   left behind or sent. Switching tabs starts the new service from scratch.
   Only the car (step 1) and the customer's details (step 3) are kept, as they
   don't depend on the service.
───────────────────────────────────────────────────────── */

/** Step 1: the car and how many travel in it. */
interface VehicleChoice {
  vehicleId: string;
  passengers: number;
}

/** Step 3: about the customer, not the trip. */
interface CustomerDetails {
  name: string;
  phone: string;
  hotel: string;
  /** Special requests. On an hourly hire this is also where planned activities go. */
  notes: string;
}

/** City → Airport or A to B: a ride from one place to another. */
interface TransferState extends Schedule {
  kind: "transfer";
  serviceType: TransferServiceId;
  /** A to B only: Cab or Private. */
  rideMode: CityRideMode;
  pickup: Place;
  dropoff: Place;
  stops: Stop[];
  /** Airport only. */
  flightNumber: string;
  luggage: string;
  returnTrip: boolean;
  returnDate: string;
  returnTime: string;
}

/** City → Tour: a day (or several) around Kigali. No luggage, no return leg. */
interface TourState extends Schedule {
  kind: "tour";
  /** A Tours venue id, when the customer came from a tour page; "" otherwise. */
  tourId: string;
  withDriver: boolean;
  pickup: Place;
  days: number;
}

/**
 * Driver hire (a car and driver for a few hours) and Self-drive (withDriver: false): the car for a few hours
 * in Kigali, or for whole days out of it. No luggage, no return leg.
 */
interface HourlyState extends Schedule {
  kind: "hourly";
  hours: string;
  /** Self-drive out of Kigali: how many days the customer keeps the car. */
  days: number;
  withDriver: boolean;
  pickup: Place;
  /** The answer to "Staying in Kigali?" is no: then dropoff says where to. */
  leavesKigali: boolean;
  dropoff: Place;
}

/** Trips: a drive to a destination elsewhere in Rwanda. */
interface TripState extends Schedule {
  kind: "trip";
  destinationId: string;
  withDriver: boolean;
  pickup: Place;
  luggage: string;
  /** The car brings the customer back (priced both ways). */
  returnTrip: boolean;
  days: number;
}

type ServiceState = TransferState | TourState | HourlyState | TripState;
type ServiceKind = ServiceState["kind"];
type ServiceOf<K extends ServiceKind> = Extract<ServiceState, { kind: K }>;

/** The places chosen so far, and the road between them once it's measured. */
export interface MapRoute {
  pickup: Coords | null;
  stops: Coords[];
  dropoff: Coords | null;
  road: Road | null;
  /** The step that's open (0 to 2), and the price once there is one. */
  step: number;
  total: number | null;
}

interface BookingFormProps {
  /** Called with what the map should show whenever it changes. */
  onRouteUpdate?: (route: MapRoute) => void;
  /** Phones: the page's map, shown right under the places, then above "Is this the right place?". */
  map?: React.ReactNode;
  /** Whose form: its tabs and its confirmation page. */
  brand: BookingBrand;
  /** SURA Iwacu: the experience packages that can be booked. */
  experiences?: ReservableExperience[];
}

/* ─────────────────────────────────────────────────────────
   CONSTANTS
───────────────────────────────────────────── */

const LAST_STEP = 2;
const MAX_DAYS = 30;

/**
 * Every price comes from lib/pricing.ts — vehicle classes, destinations and the
 * formula all live there. The message files (namespace "BookingForm") only
 * hold the words: vehicle and destination names, luggage options, tab labels.
 */

/* ─────────────────────────────────────────────────────────
   CUSTOM HOOKS
───────────────────────────────────────────────────────── */

/* ─────────────────────────────────────────────────────────
   SERVICE STATE
───────────────────────────────────────────────────────── */

const NO_PLACE: Place = { name: "", coords: null };

/** A blank service for a tab (and, on the City tab, a sub-service). */
function freshService(tab: CarTabId, cityService: CityServiceId = "airport"): ServiceState {
  const schedule: Schedule = { date: "", time: "" };
  if (tab === "hourly") {
    return { kind: "hourly", ...schedule, hours: "3", days: 1, withDriver: true, pickup: NO_PLACE, leavesKigali: false, dropoff: NO_PLACE };
  }
  if (tab === "country") {
    return {
      kind: "trip", ...schedule, destinationId: "", withDriver: true, pickup: NO_PLACE,
      luggage: "none", returnTrip: false, days: 1,
    };
  }
  if (tab === "tour") {
    return { kind: "tour", ...schedule, tourId: "", withDriver: true, pickup: NO_PLACE, days: 1 };
  }
  return {
    kind: "transfer", ...schedule, serviceType: cityService, rideMode: "cab",
    pickup: NO_PLACE, dropoff: NO_PLACE, stops: [], flightNumber: "",
    luggage: "none", returnTrip: false, returnDate: "", returnTime: "",
  };
}

function tabOf(service: ServiceState): CarTabId {
  if (service.kind === "hourly") return "hourly";
  if (service.kind === "trip") return "country";
  if (service.kind === "tour") return "tour";
  return "city";
}

function cityServiceOf(service: ServiceState): CityServiceId | null {
  return service.kind === "transfer" ? service.serviceType : null;
}

/** What the client picks first on Book a ride. */
type CityRide = "airport" | CityRideMode;

/** Which choice the service offers: Cab/Private, With driver/Self-drive, or neither. */
type TripChoice = "rideMode" | "driver" | null;

function tripChoiceFor(service: ServiceState): TripChoice {
  if (service.kind !== "transfer") return "driver";
  return service.serviceType === "inter_city" ? "rideMode" : null; // Airport: flat rate, driver included
}

/** Self-drive out of Kigali is counted in days; everything else on these tabs in hours. */
const keepsDays = (service: HourlyState) => !service.withDriver && service.leavesKigali;

/** The last day of a service that starts on `date` and runs for `days` days. */
function lastDay(date: string, days: number): string | null {
  if (!date || days <= 1) return null;
  const start = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(start)) return null;
  return new Date(start + (days - 1) * 86_400_000).toISOString().slice(0, 10);
}

/** What pricing needs from the current service (lib/booking-request.ts prices it). */
function pricingFieldsFor(service: ServiceState, road: Road | null): PricingFields {
  const base = {
    pickup: service.pickup, stops: [], dropoff: null, rideMode: null, withDriver: true,
    hours: null, destinationId: null, days: null, returnTrip: false,
    leavesKigali: false, startDate: service.date, time: service.time, returnLeg: null, road,
  };
  switch (service.kind) {
    case "transfer":
      return {
        ...base, service: service.serviceType, rideMode: service.rideMode, stops: service.stops,
        dropoff: service.dropoff, returnTrip: service.returnTrip,
        returnLeg: service.returnTrip ? { date: service.returnDate, time: service.returnTime } : null,
      };
    case "tour":
      return { ...base, service: "city_tour", withDriver: service.withDriver, days: service.days };
    case "hourly":
      return {
        ...base, service: "hourly", withDriver: service.withDriver,
        ...(keepsDays(service) ? { days: service.days } : { hours: parseInt(service.hours, 10) }),
        leavesKigali: service.leavesKigali, dropoff: service.dropoff,
      };
    case "trip":
      return {
        ...base, service: "trip", withDriver: service.withDriver, destinationId: service.destinationId || null,
        returnTrip: service.returnTrip, days: service.days,
      };
  }
}

/**
 * The quote for the current service, from lib/pricing.ts.
 * null until there's enough to price (e.g. no destination picked yet).
 */
function quoteFor(service: ServiceState, road: Road | null, vehicleId: string, cfg: PricingConfig): Quote | null {
  return quoteRequest(pricingFieldsFor(service, road), vehicleId, cfg);
}

/* ─────────────────────────────────────────────────────────
   LINK PRE-SELECTION
   A link can open the form with a service already chosen and filled in:
     /book?tab=hourly&hours=3
     /book?tab=self&area=country&days=2
     /book?tab=city&serviceType=airport&date=2026-11-02&passengers=2
     /book?tab=country&dest=musanze&vehicle=suv&driver=self
     /book?tour=gisozi&date=2026-11-02
     /book?tab=city&serviceType=inter_city&pickup=Kigali%20Heights&pickupLat=-1.95&pickupLon=30.09
   tab          Movana: city | hourly (also "hire"; with driver=self, or tab=self: you drive) | corporate
                Iwacu: tour | country (also "trips") | package | itinerary (also "custom")
                A tab the other brand offers falls back on this brand's first tab.
   serviceType  airport | inter_city → City tab;  city_tour → Tour tab
   tour         a venue id from Tours.collections (e.g. gisozi) → Tour tab
   experience   (or event) an experience slug → Package tab, with package and guests
   hours        one of HIRE_HOUR_OPTIONS → Hourly tab
   dest         a destination id or name (e.g. musanze, "Musanze (Volcanoes)") → Trips tab
   vehicle      a class id from lib/pricing.ts VEHICLES (sedan, suv, premium_suv…)
   rideMode     cab | private          driver  with | self
   pickup, pickupLat, pickupLon     the pickup address (coords put it on the map)
   dropoff, dropoffLat, dropoffLon  the drop-off address (Airport / A to B, or an hourly hire that leaves Kigali)
   area         kigali | country (leaves=1 on an old driver hire link means country)
   step         route: open on the second step
   date         YYYY-MM-DD             time  HH:MM
   passengers   a number (capped by the vehicle)
   days         a number of days (tours, trips, and self-drive out of Kigali)
   Without `tab`, the tab follows from tour, serviceType, hours or dest. Anything
   unknown is ignored, so an old or mistyped link still opens a working form.
───────────────────────────────────────────────────────── */

type ReadableParams = { get(name: string): string | null };
type Preset = { vehicle: VehicleChoice; service: ServiceState; site: RwandaSite | null; requestTab: RequestKind | null; area: RideArea | null };

const TAB_ALIASES: Record<string, TabId> = {
  city: "city", hourly: "hourly", hire: "hourly", self: "hourly", corporate: "corporate",
  tour: "tour", tours: "tour", country: "country", trips: "country",
  package: "package", packages: "package", itinerary: "custom_itinerary", custom: "custom_itinerary",
};
const CITY_SERVICES: readonly CityServiceId[] = ["airport", "inter_city"];

const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A destination by id ("musanze"), by its name, or by the first word that is an id ("Musanze (Volcanoes)"). */
function findSite(value: string, sites: RwandaSite[]): RwandaSite | null {
  const v = normalize(value);
  if (!v) return null;
  return (
    sites.find((s) => s.id === v.replace(/ /g, "_")) ??
    sites.find((s) => normalize(s.title) === v) ??
    v.split(" ").map((word) => sites.find((s) => s.id === word)).find(Boolean) ??
    null
  );
}

function readPreset(params: ReadableParams | null, sites: RwandaSite[], tours: TourVenue[], brand: BookingBrand, cfg: PricingConfig): Preset {
  const vehicle: VehicleChoice = { vehicleId: "sedan", passengers: 1 };
  if (!params) return { vehicle, service: freshService(firstCarTab(brand)), site: null, requestTab: null, area: null };
  const get = (key: string) => params.get(key)?.trim() ?? "";
  const int = (key: string, min: number, max: number) => {
    const n = Number(get(key));
    return Number.isInteger(n) && n >= min ? Math.min(n, max) : null;
  };
  const place = (prefix: "pickup" | "dropoff"): Place => {
    const name = get(prefix);
    if (!name) return NO_PLACE;
    const lat = Number(get(`${prefix}Lat`));
    const lon = Number(get(`${prefix}Lon`));
    const hasCoords = get(`${prefix}Lat`) !== "" && get(`${prefix}Lon`) !== "" &&
      Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
    return { name, coords: hasCoords ? [lat, lon] : null };
  };

  // Step 1: the car and the head count.
  const vehicleId = get("vehicle");
  if (isOffered(vehicleId, cfg)) vehicle.vehicleId = vehicleId;
  const passengers = int("passengers", 1, getVehicle(vehicle.vehicleId).maxPassengers);
  if (passengers) vehicle.passengers = passengers;

  // Which service.
  const tour = tours.find((v) => v.id === get("tour")) ?? null;
  const serviceType = get("serviceType");
  const cityService = CITY_SERVICES.includes(serviceType as CityServiceId) ? (serviceType as CityServiceId) : null;
  const hours = Number(get("hours"));
  const validHours = (HIRE_HOUR_OPTIONS as readonly number[]).includes(hours);
  const site = findSite(get("dest") || get("destination"), sites);
  // A tour, a package or a service type says more than a generic tab=city from an old link.
  const asked: TabId | null =
    tour || serviceType === "city_tour" ? "tour" :
    get("experience") || get("event") ? "package" :
    TAB_ALIASES[get("tab").toLowerCase()] ??
    (cityService ? "city" : validHours ? "hourly" : site ? "country" : null);
  const tab: TabId = asked && BRAND_TABS[brand].includes(asked) ? asked : BRAND_TABS[brand][0];
  const requestTab = isRequestTab(tab) ? tab : null;

  const area: RideArea | null = get("leaves") === "1" ? "country" : get("area") === "kigali" || get("area") === "country" ? (get("area") as RideArea) : null;

  const service = freshService(requestTab ? firstCarTab(brand) : (tab as CarTabId), cityService ?? "airport");

  // Shared by every service.
  service.pickup = place("pickup");
  if (/^\d{4}-\d{2}-\d{2}$/.test(get("date"))) service.date = get("date");
  if (/^\d{2}:\d{2}$/.test(get("time"))) service.time = get("time");

  // Service-specific.
  const driver = get("driver");
  if ((driver === "with" || driver === "self") && "withDriver" in service) {
    service.withDriver = driver === "with";
  } else if (service.kind === "hourly" && get("tab").toLowerCase() === "self") {
    service.withDriver = false;
  }
  const days = int("days", 1, MAX_DAYS);
  if (days && "days" in service) service.days = days;

  switch (service.kind) {
    case "transfer": {
      const rideMode = get("rideMode");
      if (rideMode === "cab" || rideMode === "private") service.rideMode = rideMode;
      service.dropoff = place("dropoff");
      break;
    }
    case "tour":
      if (tour) service.tourId = tour.id;
      break;
    case "hourly":
      if (validHours) service.hours = String(hours);
      service.dropoff = place("dropoff");
      service.leavesKigali = area === "country";
      break;
    case "trip":
      if (site) service.destinationId = site.id;
      break;
  }

  // A car that only comes with a driver can't be driven by the customer.
  if (service.kind === "hourly" && !service.withDriver && !getVehicle(vehicle.vehicleId).selfDrive) vehicle.vehicleId = "sedan";

  return { vehicle, service, site: service.kind === "trip" ? site : null, requestTab, area };
}

/* ─────────────────────────────────────────────────────────
   SHARED STYLE TOKENS
   Centralising repeated Tailwind fragments prevents drift.
───────────────────────────────────────────────────────── */
const cx = {
  label:     "text-sm font-bold text-foreground",
  input:     "h-14 2xl:h-16 bg-card border border-border rounded-xl text-sm 2xl:text-base font-semibold text-foreground placeholder:text-muted-foreground placeholder:font-medium shadow-sm shadow-black/[0.02] hover:border-muted-foreground/40 focus-visible:ring-4 focus-visible:ring-primary/10 focus-visible:ring-offset-0 focus-visible:border-primary transition-all",
  iconSlot:  "absolute left-0 top-0 bottom-0 w-12 flex items-center justify-center pointer-events-none z-10",
  amber:     "text-primary",
  amberBorder: "border-primary bg-card ring-1 ring-primary",
} as const;

/* ─────────────────────────────────────────────────────────
   SUB-COMPONENTS
───────────────────────────────────────────────────────── */

interface OSMInputProps {
  label:    string;
  onSelect: (coords: [number, number], name: string) => void;
  icon:     React.ElementType;
  showGPS?: boolean;
  /** Text to start with, e.g. an address passed in the link. */
  defaultValue?: string;
  /** Called with whatever is typed: the place chosen before no longer counts. */
  onType?: (text: string) => void;
  /** Only a place from the list will do. `chosen`: one is. Says so under the field until then. */
  mustChoose?: { chosen: boolean };
  /** Offered before anything is typed (the airport, on an airport transfer). */
  suggestion?: FoundPlace;
  /** Shown under the field, e.g. the distance. */
  children?: React.ReactNode;
}

export function OSMInput({ label, onSelect, icon: Icon, showGPS = false, defaultValue = "", onType, mustChoose, suggestion, children }: OSMInputProps) {
  const t = useTranslations("BookingForm");
  const [query, setQuery]           = useState(defaultValue);
  const [open, setOpen]             = useState(false);
  // What's in the box was picked from the list: nothing left to search for.
  const [picked, setPicked]         = useState(defaultValue);
  const inputId                     = React.useId();
  const listId                      = `${inputId}-list`;
  const hintId                      = `${inputId}-hint`;
  const fieldRef                    = React.useRef<HTMLDivElement>(null);

  const { full } = usePlaceName();
  const found = usePlaceSearch(query, query !== picked || (mustChoose !== undefined && !mustChoose.chosen));
  const offers = useMemo<PlaceSearch | null>(() => (suggestion ? { places: [suggestion], status: "found" } : null), [suggestion]);
  const search = !query.trim() && offers ? offers : found;
  const { locate, isLoading: gpsLoading, error: gpsError } = useGeolocation();

  const choose = (coords: Coords, name: string) => {
    setQuery(name);
    setPicked(name);
    setOpen(false);
    onSelect(coords, name);
  };
  const pick = (p: FoundPlace) => choose(p.coords, full(p));

  // On phones, bring the field up once the keyboard is out, so its list isn't hidden behind the keys.
  const keepInView = () => {
    if (!window.matchMedia("(max-width: 1023.98px)").matches) return;
    setTimeout(() => fieldRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 300);
  };

  const showList = open && search.status !== "idle" && search.status !== "loading";
  const keys = usePlaceKeys(search, showList, pick, () => setOpen(false));
  const busy = search.status === "loading" && open;
  const unchosen = mustChoose !== undefined && !mustChoose.chosen && query.trim() !== "" && !open;

  return (
    <div ref={fieldRef} className="space-y-2 relative scroll-mt-4">
      <Label htmlFor={inputId} className={cx.label}>{label}</Label>
      <div className="relative group">
        <div className={cx.iconSlot}>
          <Icon className={`w-4 h-4 ${cx.amber}`} />
        </div>
        <Input
          id={inputId}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setPicked(""); setOpen(true); onType?.(e.target.value); }}
          onFocus={() => { setOpen(true); keepInView(); }}
          onBlur={() => setTimeout(() => setOpen(false), 200)}
          onKeyDown={keys.onKeyDown}
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-controls={showList ? listId : undefined}
          aria-expanded={showList}
          aria-activedescendant={keys.active >= 0 ? `${listId}-${keys.active}` : undefined}
          aria-invalid={unchosen || undefined}
          aria-describedby={unchosen ? hintId : undefined}
          className={`${cx.input} pl-12 ${showGPS || busy ? "pr-12" : "pr-4"} text-ellipsis ${showList ? "border-primary" : ""}`}
          placeholder={t("searchPlaceholder", { label })}
        />
        {showGPS ? (
          <button
            type="button"
            onClick={() => locate(choose)}
            aria-label={t("useLocation")}
            className="absolute right-1 top-1 bottom-1 w-11 rounded-lg flex items-center justify-center hover:bg-muted/70 transition-colors z-20"
          >
            {busy || gpsLoading ? (
              <Loader2 className={`w-4 h-4 animate-spin ${cx.amber}`} />
            ) : (
              <Crosshair className="w-4 h-4 text-muted-foreground" />
            )}
          </button>
        ) : busy && (
          <Loader2 className={`absolute right-4 top-1/2 -mt-2 w-4 h-4 animate-spin ${cx.amber}`} aria-hidden="true" />
        )}
        {showList && (
          <PlaceOptions id={listId} label={t("suggestionsLabel", { label })} search={search} active={keys.active} onPick={pick} />
        )}
      </div>
      {unchosen && <p id={hintId} className="text-sm font-bold text-destructive">{t("places.choose")}</p>}
      {gpsError && !unchosen && <p role="status" className="text-sm font-semibold text-foreground/80">{gpsError}</p>}
      {children}
    </div>
  );
}

/* ── Stepper ──────────────────────────────────────────── */

interface StepperProps {
  label:    string;
  value:    number;
  min?:     number;
  max?:     number;
  onChange: (value: number) => void;
}

function Stepper({ label, value, min = 1, max = 20, onChange }: StepperProps) {
  const t = useTranslations("BookingForm");
  const decrementId = React.useId();
  const incrementId = React.useId();

  return (
    <div className="space-y-2 short:space-y-0 short:flex short:items-center short:gap-3">
      <Label className={cx.label}>{label}</Label>
      <div className="flex items-center h-14 short:h-9 short:flex-1 rounded-xl border border-border bg-card shadow-sm shadow-black/[0.02] overflow-hidden" role="group" aria-label={label}>
        <button
          type="button"
          id={decrementId}
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          aria-label={t("decrease", { label })}
          className="w-14 h-full flex items-center justify-center border-r border-border
            hover:bg-muted/40 text-muted-foreground hover:text-primary transition-colors
            disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <output
          htmlFor={`${decrementId} ${incrementId}`}
          className="flex-1 text-center text-sm font-extrabold text-foreground tracking-widest"
        >
          {value}
        </output>
        <button
          type="button"
          id={incrementId}
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          aria-label={t("increase", { label })}
          className="w-14 h-full flex items-center justify-center border-l border-border
            hover:bg-muted/40 text-muted-foreground hover:text-primary transition-colors
            disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

/* ── ChoiceToggle (Cab / Private, With driver / Self-drive) ── */

interface ChoiceOption<T extends string> {
  id:        T;
  label:     string;
  hint:      string;
  disabled?: boolean;
}

interface ChoiceToggleProps<T extends string> {
  label:    string;
  /** null: nothing chosen yet. */
  value:    T | null;
  options:  ChoiceOption<T>[];
  onChange: (value: T) => void;
  /** Shown under the toggle, e.g. why an option is switched off. */
  note?:    string | null;
  /** Beside the label while nothing is chosen, e.g. "Choose one". */
  prompt?:  string;
}

function ChoiceToggle<T extends string>({ label, value, options, onChange, note, prompt }: ChoiceToggleProps<T>) {
  const labelId = React.useId();
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span id={labelId} className={cx.label}>{label}</span>
        {value === null && prompt && <span className="rounded-full bg-secondary/20 px-2.5 py-0.5 text-sm font-extrabold text-foreground">{prompt}</span>}
      </div>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className={`grid ${options.length === 3 ? "grid-cols-3" : "grid-cols-2"} gap-1 p-1 rounded-xl bg-muted/70`}
      >
        {options.map((o) => {
          const selected = o.id === value;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={o.disabled}
              onClick={() => onChange(o.id)}
              className={`flex flex-col items-center justify-center gap-0.5 px-1.5 py-2.5 rounded-lg border text-center leading-tight transition-all
                disabled:opacity-40 disabled:cursor-not-allowed ${
                selected
                  ? "bg-card border-primary/30 text-primary shadow-sm"
                  : `${value === null ? "border-border bg-card shadow-sm" : "border-transparent"} text-foreground/80 hover:text-foreground disabled:hover:text-foreground/80`
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-extrabold">
                {value === null && <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-2 border-muted-foreground/60" />}
                {o.label}
              </span>
              <span className={`text-sm font-semibold ${selected ? "text-primary/80" : "text-foreground/80"}`}>
                {o.hint}
              </span>
            </button>
          );
        })}
      </div>
      {note && <p className="text-sm font-semibold text-foreground/80">{note}</p>}
    </div>
  );
}

/* ── CollapsibleSection ───────────────────────────────── */

interface CollapsibleSectionProps {
  title:       string;
  children:    React.ReactNode;
  defaultOpen?: boolean;
}

function CollapsibleSection({ title, children, defaultOpen = false }: CollapsibleSectionProps) {
  const [open, setOpen]  = useState(defaultOpen);
  const contentId        = React.useId();
  const headingId        = React.useId();

  return (
    <div className="rounded-xl border border-border/80 bg-card overflow-hidden">
      <button
        type="button"
        id={headingId}
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between px-4 py-3.5 bg-muted/40 hover:bg-muted/70 transition-colors"
      >
        <span className="text-sm font-extrabold text-foreground/80">{title}</span>
        {open
          ? <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
          : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
        }
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={contentId}
            role="region"
            aria-labelledby={headingId}
            key="content"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="p-4 space-y-4">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────
   ICON SLOT — shared layout for form-field icons
───────────────────────────────────────────────────────── */
function IconSlot({ icon: Icon }: { icon: React.ElementType }) {
  return (
    <div className={cx.iconSlot}>
      <Icon className={`w-4 h-4 ${cx.amber}`} aria-hidden="true" />
    </div>
  );
}

/* ─────────────────────────────────────────────────────────
   MAIN COMPONENT
───────────────────────────────────────────────────────── */

/**
 * The booking form. /book is pre-rendered once for everyone, so the URL query
 * (?tab=…) is only known in the browser: the server sends the form with its
 * defaults, and on load the browser swaps in the one pre-selected from the link.
 */
export default function BookingForm(props: BookingFormProps) {
  return (
    <Suspense fallback={<BookingFormView {...props} params={null} />}>
      <BookingFormFromUrl {...props} />
    </Suspense>
  );
}

function BookingFormFromUrl(props: BookingFormProps) {
  const params = useSearchParams();
  return <BookingFormView {...props} params={params} />;
}


// Saving (saveBooking), the reference and the phone rule live in components/booking-submit.ts.

function BookingFormView({ onRouteUpdate, map, params, brand, experiences = [] }: BookingFormProps & { params: ReadableParams | null }) {
  const contact = useSiteContact();
  const router = useRouter();
  const t = useTranslations("BookingForm");
  const tw = useTranslations("BookingForm.whatsapp");
  const tTours = useTranslations("Tours");
  const format = useFormatter();
  // Live rates (kept fresh by PricingProvider); the server re-prices with the same document.
  const holidayNote = useHolidayNote();
  const { config: pricing, revision: pricingRevision, refresh: refreshPricing } = usePricingState();

  // This brand's tabs, in its order.
  const allTabs          = t.raw("tabs") as TabOption[];
  const tabs             = BRAND_TABS[brand].flatMap((id) => allTabs.filter((x) => x.id === id));
  const vehicleLabels    = t.raw("vehicles") as Record<string, VehicleLabel>;
  const serviceTypes     = t.raw("serviceTypes") as ServiceTypeOption[];
  const luggageOptions   = t.raw("luggageOptions") as LuggageOption[];
  const siteLabels       = t.raw("sites") as Record<string, { title: string; region: string }>;
  const tourCollections  = tTours.raw("collections") as { venues: TourVenue[] }[];

  // Destinations (distance, zone, coords) come from lib/pricing.ts; names from the messages.
  const sites: RwandaSite[] = useMemo(
    () =>
      DESTINATIONS.filter((d) => siteLabels[d.id]).map((d) => ({
        id: d.id,
        coords: d.coords,
        title: siteLabels[d.id].title,
        region: siteLabels[d.id].region,
      })),
    [siteLabels]
  );
  const tours: TourVenue[] = useMemo(() => tourCollections.flatMap((c) => c.venues), [tourCollections]);

  // What the link pre-selected — read once, on the first load.
  const [preset] = useState(() => readPreset(params, sites, tours, brand, pricing));

  const [chosen, setVehicle]                = useState<VehicleChoice>(preset.vehicle);
  const [service, setService]               = useState<ServiceState>(preset.service);
  // Set while a request tab (corporate, package, custom itinerary) is open.
  const [requestTab, setRequestTab]         = useState<RequestKind | null>(preset.requestTab);
  // Movana, asked first: inside Kigali or the countryside. A link that names the places has answered it.
  const [area, setArea]                     = useState<RideArea | null>(() =>
    preset.area ?? areaOf(pricingFieldsFor(preset.service, null), pricing));
  const [customer, setCustomer]             = useState<CustomerDetails>({ name: "", phone: "", hotel: "", notes: "" });
  const [tripSearch, setTripSearch]         = useState(preset.site?.title ?? "");
  const [showTripDropdown, setShowTripDropdown] = useState(false);
  const [step, setStep]                     = useState(() => (params?.get("step") === "route" ? 1 : 0));
  /** A to B inside Kigali is a city ride, not an inter-city one. */
  const serviceTypeLabel = (id: string) => (id === "inter_city" && area === "kigali" ? t("cityRide") : serviceTypes.find((x) => x.id === id)?.label ?? id);
  const [formError, setFormError]           = useState<string | null>(null);
  const [submitState, setSubmitState]       = useState<"idle" | "saving" | "saved" | "notSaved">("idle");
  const [savedRef, setSavedRef]             = useState<string | null>(null);
  // Set when the rates changed while the form was open: the total that was actually sent.
  const [priceUpdated, setPriceUpdated]     = useState<number | null>(null);
  // Final check: "Yes, these are the right places."
  const [placesConfirmed, setPlacesConfirmed] = useState(false);
  // The place isn't in the list: send what was typed, without a price, and the team quotes it.
  const [askTeam, setAskTeam]               = useState(false);
  const panelRef                            = React.useRef<HTMLDivElement>(null);
  const nextStopId                          = React.useRef(0);

  const activeTab: TabId = requestTab ?? tabOf(service);
  const selfDriving = service.kind === "hourly" && !service.withDriver;

  /* ── State updates ───────────────────────────────── */

  /** Change fields of the current service, if it is still of that kind. */
  const patch = useCallback(
    <K extends ServiceKind>(kind: K, changes: Partial<ServiceOf<K>>) =>
      setService((prev) => (prev.kind === kind ? ({ ...prev, ...changes } as ServiceState) : prev)),
    []
  );
  const setPickup   = (place: Place) => { resetChecks(); setService((prev) => ({ ...prev, pickup: place })); };
  const setDropoff  = (place: Place) => {
    resetChecks();
    setService((prev) => (prev.kind === "transfer" || prev.kind === "hourly" ? { ...prev, dropoff: place } : prev));
  };
  const setSchedule = (changes: Partial<Schedule>) => setService((prev) => ({ ...prev, ...changes }));
  const setCustomerField = (key: keyof CustomerDetails, value: string) =>
    setCustomer((prev) => ({ ...prev, [key]: value }));

  const goToStep = (next: number) => {
    setStep(Math.max(0, Math.min(LAST_STEP, next)));
    // The page itself scrolls, so bring the form back into view.
    panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  /** A changed place has to be looked at again before it's sent. */
  const resetChecks = () => {
    setPlacesConfirmed(false);
    setAskTeam(false);
  };

  /** A new tab is a new service: nothing typed for the old one is kept or sent. */
  const switchTab = (tab: TabId) => {
    if (tab === activeTab) return;
    if (isRequestTab(tab)) {
      setRequestTab(tab);
      return;
    }
    setRequestTab(null);
    const fresh = freshService(tab);
    setService(fresh.kind === "hourly" ? { ...fresh, leavesKigali: area === "country" } : fresh);
    setTripSearch("");
    resetChecks();
  };

  /** Hire a car: we drive you, or you drive. A car that only comes with a driver makes way for one the client may drive. */
  const chooseDriving = (choice: "with" | "self") => {
    setFormError(null);
    patch("hourly", { withDriver: choice === "with" });
    if (choice === "self" && !selectedVehicle.selfDrive) chooseVehicle(smallestCarFor("self", vehicle.passengers, pricing));
  };

  const chooseArea = (next: RideArea) => {
    resetChecks();
    setArea(next);
    setFormError(null);
    patch("hourly", { leavesKigali: next === "country" });
  };

  /** Airport, Cab and Private share the City tab's places, date and stops; only the flight number is Airport's own. */
  const chooseRide = (id: CityRide) => {
    setFormError(null);
    setService((prev) =>
      prev.kind !== "transfer" ? prev :
      id === "airport" ? { ...prev, serviceType: "airport" } :
      { ...prev, serviceType: "inter_city", rideMode: id, flightNumber: "" }
    );
  };

  const vehicleName = (id: string) => vehicleLabels[id]?.name ?? id;

  const chooseVehicle = (id: string) => {
    const v = getVehicle(id);
    // Keep the passenger count within what the new car can take.
    setVehicle((prev) => ({ vehicleId: v.id, passengers: Math.min(prev.passengers, v.maxPassengers) }));
  };

  const filteredTrips = useMemo(
    () =>
      sites.filter((s) =>
        s.title.toLowerCase().includes(tripSearch.toLowerCase())
      ),
    [tripSearch, sites]
  );

  /* ── The road: one measurement for the map, the price and the server ── */
  const points = useMemo(() => roadPoints(pricingFieldsFor(service, null), pricing), [service, pricing]);
  const { road, status: roadStatus } = useRoad(requestTab ? null : points);

  // What the map shows. Reported to the page, which owns the map.
  const mapRoute = useMemo<Omit<MapRoute, "step" | "total">>(() => {
    if (requestTab) return { pickup: null, stops: [], dropoff: null, road: null };
    const to =
      service.kind === "transfer" || (service.kind === "hourly" && service.leavesKigali) ? service.dropoff.coords :
      service.kind === "trip" ? DESTINATIONS.find((d) => d.id === service.destinationId)?.coords ?? null : null;
    return {
      pickup: service.pickup.coords,
      stops: service.kind === "transfer" ? service.stops.flatMap((s) => (s.coords ? [s.coords] : [])) : [],
      dropoff: to,
      road,
    };
  }, [service, road, requestTab]);

  /* ── The car ─────────────────────────────────────── */
  // A cab doesn't go beyond pricing.outOfTown.taxiMaxKm, and no coach comes as one: then the ride is private.
  const cabTooFar  = road !== null && !road.city && !cabReaches(road.carKm, pricing);
  const cabMax     = mostPeople("cab", pricing);
  const cabTooFull = chosen.passengers > cabMax;
  const rideMode: CityRideMode = service.kind !== "transfer" || cabTooFar || cabTooFull ? "private" : service.rideMode;
  const isCab      = cityServiceOf(service) === "inter_city" && rideMode === "cab";
  // A cab client isn't asked for a car type: the price is the smallest one that seats everyone, whatever comes
  // (Lionel, 27 Dec 2026). The same car stands in when the chosen one is too small for the group.
  const vehicleId = isCab || getVehicle(chosen.vehicleId).maxPassengers < chosen.passengers
    ? smallestCarFor(isCab ? "cab" : selfDriving ? "self" : "private", chosen.passengers, pricing)
    : chosen.vehicleId;
  const vehicle: VehicleChoice = { vehicleId, passengers: chosen.passengers };
  const selectedVehicle = getVehicle(vehicle.vehicleId);
  /** For people: a cab is any car that seats them. */
  const carText = isCab ? t("rideMode.cabCar", { count: vehicle.passengers }) : vehicleName(selectedVehicle.id);

  const tripQuote = useMemo(() => quoteFor(service, road, vehicleId, pricing), [service, road, vehicleId, pricing]);

  /* ── With driver / Self-drive ─────────────────────── */
  const tripChoice = tripChoiceFor(service);
  // Premium SUV, Luxury SUV and Coach are with-driver only.
  // The customer's own choice is kept and comes back if they switch to a class that offers it.
  const selfDriveAllowed = selectedVehicle.selfDrive;
  const withDriver       = !selfDriveAllowed || ("withDriver" in service ? service.withDriver : true);

  /* ── Why there's no price, when there isn't one ──── */
  const pricingFields = { ...pricingFieldsFor(service, road), withDriver };
  const isRoadService = usesRoad(pricingFields.service);
  const hireLeaves    = hireLeavesKigali(pricingFields, pricing);
  // The day and hour move the price (holidays, a car back after 23:00), so none shows before they are in: the first one seen stays.
  const noWhen        = !service.date || (isRoadService && !service.time);
  const unpriced      = noPriceReason(pricingFields, pricing);
  const noPrice       = noWhen && unpriced !== "places" && unpriced !== "airport" ? "when" : unpriced;
  // Typed, but not chosen from the list.
  const unplaced      = [pricingFields.pickup, ...pricingFields.stops, ...(service.kind === "transfer" || hireLeaves ? [pricingFields.dropoff] : [])]
    .some((p) => p && p.name.trim().length >= 3 && !p.coords);
  // Nothing the customer can do: the team sets this price.
  const teamPrices    = (noPrice === "road" && roadStatus === "failed") || (isRoadService && askTeam && unplaced);
  const outOfTown     = road !== null && !road.city;
  // The places decide the price, so an answer that doesn't match them has to be put right.
  const placesArea    = isRoadService ? areaOf(pricingFields, pricing) : null;
  const wrongArea     = area !== null && placesArea !== null && placesArea !== area;

  const total = noPrice || teamPrices ? null : tripQuote?.total ?? null;
  useEffect(
    () => onRouteUpdate?.({ ...mapRoute, step: requestTab ? 0 : step, total: requestTab ? null : total }),
    [onRouteUpdate, mapRoute, step, total, requestTab]
  );
  const priceMessage =
    teamPrices ? t("noPrice.team") :
    noPrice === "road" ? t("noPrice.measuring") :
    noPrice === "places" ? t(service.kind === "hourly" ? "noPrice.hirePlace" : "noPrice.choose") :
    noPrice ? t(`noPrice.${noPrice}`, { service: t(`rideMode.${rideMode}`) }) :
    t("chooseDestination");

  /** "122 km, about 2 h 45" */
  const roadText = (r: Road) => t("road", { km: format.number(r.km, { maximumFractionDigits: r.km < 10 ? 1 : 0 }), time: driveTime(r.minutes) });
  const driveTime = (minutes: number) => {
    const m = Math.max(5, Math.round(minutes / 5) * 5);
    return m < 60 ? t("minutes", { minutes: m }) : t("hoursMinutes", { hours: Math.floor(m / 60), minutes: String(m % 60).padStart(2, "0") });
  };

  // The note under the total says what the price covers. It follows the quote
  // (Airport/Cab = fixed fare); before a destination is picked, the driver choice.
  const noteKind: PriceNoteKind = tripQuote
    ? priceNoteKind(tripQuote)
    : withDriver ? "withDriver" : "selfDrive";
  // A car that suits the route better, with its price. The customer decides.
  const suggested = total === null || isCab ? null : suggestedVehicle(pricingFields, vehicle.vehicleId, vehicle.passengers, pricing);
  const suggestedPrice = suggested && quoteFor(service, road, suggested.id, pricing)?.total;
  // Back after hours in the holiday season keeps the car one more day: say why, and what leaving earlier costs.
  const lateText = (found: { leaveBy: string | null } | null, kind: "late" | "lateHire" | "lateBack", date: string, earlier: (time: string) => ServiceState) => {
    if (!found) return null;
    const backBy = `${pricing.outOfTown.backByHour}:00`;
    // No earlier hour that day, or it has already gone: there is nothing to advise.
    if (!found.leaveBy || isPast({ date, time: found.leaveBy })) return t(`priceNotes.${kind}Gone`, { backBy });
    const price = quoteFor(earlier(found.leaveBy), road, vehicle.vehicleId, pricing)?.total ?? 0;
    return t(`priceNotes.${kind}`, { backBy, leaveBy: found.leaveBy, price: `${format.number(price)} ${t("currency")}` });
  };
  const lateNote = total === null ? null : [
    lateText(tripQuote?.lateDay ? lateDeparture(pricingFields, vehicle.vehicleId, pricing) : null,
      service.kind === "hourly" && !hireLeaves ? "lateHire" : "late", service.date, (time) => ({ ...service, time })),
    lateText(tripQuote?.lateBack ? lateReturn(pricingFields, vehicle.vehicleId, pricing) : null,
      "lateBack", service.kind === "transfer" ? service.returnDate : "", (returnTime) => ({ ...service, returnTime }) as ServiceState),
  ].filter(Boolean).join(" ") || null;
  // How many days of the car the price counts, and why.
  const daysNote = total === null ? null : carDaysNote(pricingFields, tripQuote, pricing);
  // (A late one is explained by lateNote.)
  const daysText = !daysNote || daysNote.why === "late" ? null : [
    t(`carDays.${daysNote.why}`, { count: daysNote.count, hours: daysNote.hours }),
    daysNote.afterMidnight ? t("carDays.afterMidnight") : null,
  ].filter(Boolean).join(" ");
  const priceNote =
    teamPrices || noPrice ? null : [
      outOfTown && withDriver && tripQuote?.method !== "cab" ? t("priceNotes.outOfTown") : t(`priceNotes.${noteKind}`),
      hasHolidayPrice(pricingFields, tripQuote, pricing) ? holidayNote : null,
      tripQuote?.noCarExtra ? t("priceNotes.noCar", { extra: `${format.number(tripQuote.noCarExtra)} ${t("currency")}` }) : null,
    ].filter(Boolean).join(" ");
  // Self-drive: the caution is never part of the price. Our team collects it.
  const caution = tripChoice === "driver" && !withDriver ? `${format.number(SELF_DRIVE_CAUTION_RWF)} ${t("currency")}` : null;
  const electricAway = (outOfTown || hireLeaves) && selectedVehicle.fuel === "electric";

  const areaToggle = (
    <ChoiceToggle<RideArea>
      label={t("area.label")}
      prompt={t("area.choose")}
      value={area}
      onChange={chooseArea}
      options={[
        { id: "kigali",  label: t("area.kigali"),  hint: t("area.kigaliHint") },
        { id: "country", label: t("area.country"), hint: t("area.countryHint") },
      ]}
    />
  );
  const areaFix = wrongArea && placesArea && (
    <div role="alert" className="space-y-3 rounded-xl border border-secondary bg-secondary/10 px-4 py-3 text-sm font-semibold text-foreground">
      <p>{t(`area.wrong.${placesArea}`)}</p>
      <button
        type="button"
        onClick={() => chooseArea(placesArea)}
        className="h-11 rounded-xl border border-primary bg-card px-4 font-extrabold text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15"
      >
        {t("area.change", { area: t(`area.${placesArea}`) })}
      </button>
    </div>
  );

  // "Airport" is chosen, and neither place is the airport.
  const airportFix = noPrice === "airport" && (
    <div role="alert" className="space-y-3 rounded-xl border border-secondary bg-secondary/10 px-4 py-3 text-sm font-semibold text-foreground">
      <p>{t("airportFix.text")}</p>
      <button
        type="button"
        onClick={() => chooseRide(rideMode)}
        className="h-11 rounded-xl border border-primary bg-card px-4 font-extrabold text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15"
      >
        {t("airportFix.change", { service: t(`rideMode.${rideMode}`) })}
      </button>
    </div>
  );

  const rideToggle = service.kind === "transfer" && (
    <ChoiceToggle<CityRide>
      label={t("rideMode.label")}
      value={service.serviceType === "airport" ? "airport" : rideMode}
      onChange={chooseRide}
      options={[
        { id: "airport", label: serviceTypeLabel("airport"), hint: t("rideMode.airportHint") },
        { id: "cab",     label: t("rideMode.cab"),     hint: t("rideMode.cabHint"), disabled: cabTooFar || cabTooFull },
        { id: "private", label: t("rideMode.private"), hint: t("rideMode.privateHint") },
      ]}
      note={cabTooFull ? t("rideMode.cabFull", { max: cabMax }) : null}
    />
  );
  // They chose Cab, and the places are too far for one: it's private now, so the car is theirs to choose.
  const cabBecamePrivate = service.kind === "transfer" && service.serviceType === "inter_city" && service.rideMode === "cab" && cabTooFar && (
    <div role="status" className="space-y-3 rounded-xl border border-secondary bg-secondary/10 px-4 py-3 text-sm font-semibold text-foreground">
      <p>{t("rideMode.nowPrivate", { km: pricing.outOfTown.taxiMaxKm, vehicle: vehicleName(selectedVehicle.id) })}</p>
      <button
        type="button"
        onClick={() => goToStep(0)}
        className="h-11 rounded-xl border border-primary bg-card px-4 font-extrabold text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15"
      >
        {t("rideMode.chooseCar")}
      </button>
    </div>
  );

  const driverToggle = (
    <ChoiceToggle<"with" | "self">
      label={t("driverMode.label")}
      value={withDriver ? "with" : "self"}
      onChange={(choice) =>
        setService((prev) => ("withDriver" in prev ? { ...prev, withDriver: choice === "with" } : prev))
      }
      options={[
        { id: "with", label: t("driverMode.withDriver"), hint: t("driverMode.withDriverHint") },
        { id: "self", label: t("driverMode.selfDrive"),  hint: t("driverMode.selfDriveHint"), disabled: !selfDriveAllowed },
      ]}
      note={selfDriveAllowed ? null : t("driverMode.chauffeurOnly", { vehicle: vehicleName(selectedVehicle.id) })}
    />
  );

  const hireToggle = (
    <ChoiceToggle<"with" | "self">
      label={t("hireMode.label")}
      value={selfDriving ? "self" : "with"}
      onChange={chooseDriving}
      options={[
        { id: "with", label: t("hireMode.with"), hint: t("hireMode.withHint") },
        { id: "self", label: t("hireMode.self"), hint: t("hireMode.selfHint") },
      ]}
    />
  );

  /* ── Submission ───────────────────────────────────── */

  const tourTitle = (id: string) => tours.find((v) => v.id === id)?.title ?? "";
  const siteTitle = (id: string) => sites.find((s) => s.id === id)?.title ?? id;

  /** The request as plain data, built only from the fields the current service has. */
  const buildBookingRequest = (): BookingRequest => {
    const s = service;
    const base = {
      tripType:    tripQuote?.method ?? null,
      vehicleId:   selectedVehicle.id,
      withDriver:  tripChoice === "driver" ? withDriver : true,
      rideMode:    tripChoice === "rideMode" ? rideMode : null,
      passengers:  vehicle.passengers,
      pickup:      s.pickup,
      startDate:   s.date,
      time:        s.time,
      clientName:  customer.name.trim(),
      clientPhone: customer.phone.trim(),
      hotel:       customer.hotel.trim(),
      notes:       customer.notes.trim(),
      grandTotal:  total,
      priceNote:   noteKind,
      pricingRevision,
    };
    // Every field of the request starts empty (EMPTY_REQUEST); each service fills in its own.
    const none = { ...EMPTY_REQUEST, ...base };

    switch (s.kind) {
      case "transfer":
        return {
          ...base, ...none,
          service:      s.serviceType,
          luggage:      s.luggage,
          stops:        s.stops.filter((w) => w.name).map(({ name, coords }) => ({ name, coords })),
          dropoff:      s.dropoff,
          destination:  s.dropoff.name,
          flightNumber: s.serviceType === "airport" ? s.flightNumber.trim() || null : null,
          returnTrip:   s.returnTrip,
          returnLeg:    s.returnTrip ? { date: s.returnDate, time: s.returnTime } : null,
          endDate:      s.returnTrip && s.returnDate && s.returnDate !== s.date ? s.returnDate : null,
        };
      case "tour":
        return {
          ...base, ...none,
          service:     "city_tour",
          destination: s.tourId ? tourTitle(s.tourId) : "",
          tourId:      s.tourId || null,
          days:        s.days,
          endDate:     lastDay(s.date, s.days),
        };
      case "hourly":
        return {
          ...base, ...none,
          service:      "hourly",
          ...(keepsDays(s) ? { days: s.days, endDate: lastDay(s.date, s.days) } : { hours: parseInt(s.hours, 10) }),
          leavesKigali: s.leavesKigali,
          dropoff:      hireLeaves ? s.dropoff : null,
          destination:  hireLeaves ? s.dropoff.name : "",
        };
      case "trip":
        return {
          ...base, ...none,
          service:       "trip",
          destinationId: s.destinationId || null,
          destination:   s.destinationId ? siteTitle(s.destinationId) : "",
          luggage:     s.luggage,
          returnTrip:  s.returnTrip,
          days:        s.days,
          endDate:     lastDay(s.date, s.days),
        };
    }
  };

  /** The WhatsApp text for a request, in the customer's language, with its reference once saved. */
  const formatWhatsAppMessage = (r: BookingRequest, ref: string | null): string => {
    const dash = tw("empty");
    const service =
      r.service === "hourly" && !r.withDriver ? tw(r.hours ? "serviceSelfHours" : "serviceSelf", { hours: r.hours ?? "" }) :
      r.service === "hourly" ? tw("serviceHourly", { hours: r.hours ?? "" }) :
      r.service === "trip"   ? tw("serviceCountry", { trip: r.destination || dash }) :
      tw("serviceCity", { type: serviceTypeLabel(r.service) });

    const lines: (string | null)[] = [
      tw("header"),
      ref ? `${tw("reference")}: ${ref}` : null,
      "",
      `${tw("service")}: ${service}`,
      `${tw("vehicle")}: ${r.rideMode === "cab" ? carText : vehicleName(r.vehicleId)}`,
      r.rideMode
        ? `${tw("rideType")}: ${t(`rideMode.${r.rideMode}`)}`
        : tripChoice === "driver"
          ? `${tw("driver")}: ${r.withDriver ? t("driverMode.withDriver") : t("driverMode.selfDrive")}`
          : null,
      `${tw("passengers")}: ${r.passengers}`,
      r.luggage ? `${tw("luggage")}: ${luggageOptions.find((l) => l.id === r.luggage)?.label ?? dash}` : null,
      "",
      `${tw("pickup")}: ${r.pickup.name || dash}`,
      r.stops.length ? `${tw("stops")}: ${r.stops.map((w) => w.name).join(" → ")}` : null,
      r.service === "city_tour"
        ? (r.destination ? `${tw("tour")}: ${r.destination}` : null)
        : r.service === "hourly" && !r.destination ? null
        : `${tw("dropoff")}: ${r.destination || dash}`,
      isRoadService && road ? `${tw("distance")}: ${roadText(road)}` : null,
      isRoadService && points ? `${tw("map")}: ${mapLink(points)}` : null,
      r.hotel ? `${tw("hotel")}: ${r.hotel}` : null,
      "",
      `${tw("date")}: ${r.startDate || dash}  ${tw("time")}: ${r.time || dash}`,
      r.days !== null ? `${tw("days")}: ${r.days}${r.endDate ? ` (${r.startDate} → ${r.endDate})` : ""}` : null,
      r.flightNumber ? `${tw("flight")}: ${r.flightNumber}` : null,
      r.returnLeg
        ? `${tw("returnTrip")}: ${r.returnLeg.date || dash} @ ${r.returnLeg.time || dash}`
        : r.returnTrip ? `${tw("returnTrip")}: ${tw("returnToPickup")}` : null,
      "",
      r.clientName  ? `${tw("name")}: ${r.clientName}`   : null,
      r.clientPhone ? `${tw("phone")}: ${r.clientPhone}` : null,
      r.notes       ? `${tw("notes")}: ${r.notes}`       : null,
      "",
      `${tw("total")}: ${r.grandTotal === null ? (isRoadService ? tw("priceByTeam") : dash) : `${format.number(r.grandTotal)} ${t("currency")}`}`,
      caution ? `${tw("caution")}: ${caution}. ${t("caution.hint")}` : null,
      r.grandTotal === null && isRoadService ? null : priceNote ?? t(`priceNotes.${r.priceNote}`),
      daysText,
      lateNote,
      electricAway ? t("electricAway") : null,
    ];

    // Drop empty fields, and the blank line left by a section with nothing in it.
    return lines
      .filter((l): l is string => l !== null)
      .filter((l, i, all) => l !== "" || (i > 0 && all[i - 1] !== ""))
      .join("\n");
  };

  /** The first thing a booking can't go without, and the step that has it. */
  const missingField = (): { step: number; key: string } | null => {
    if (isRoadService && !area) return { step: 0, key: "rideArea" };
    if (service.kind === "trip" && !service.destinationId) return { step: 1, key: "destination" };
    if (isRoadService && !service.pickup.name.trim()) return { step: 1, key: "pickup" };
    if (service.kind === "transfer" || hireLeaves) {
      const to = (service as TransferState | HourlyState).dropoff;
      if (!to.name.trim()) return { step: 1, key: "destination" };
    }
    // A name alone could be two places: only one from the list, unless the team is to work it out.
    if (isRoadService && !askTeam && (noPrice === "places" || !service.pickup.coords)) return { step: 1, key: "place" };
    // A tour can leave its pickup empty, but one that is typed must be a real place too.
    if (!isRoadService && !askTeam && unplaced) return { step: 1, key: "place" };
    if (wrongArea) return { step: 1, key: "rideArea" };
    if (noPrice === "airport") return { step: 1, key: "airport" };
    if (!service.date) return { step: 1, key: "date" };
    if (isRoadService && !service.time) return { step: 1, key: "time" };
    if (isPast(service)) return { step: 1, key: "past" };
    if (service.kind === "transfer" && service.returnTrip && service.returnDate &&
      `${service.returnDate}T${service.returnTime || "24:00"}` <= `${service.date}T${service.time}`) return { step: 1, key: "returnDate" };
    if (noPrice === "returnDate") return { step: 1, key: "returnDate" };
    if (noPrice === "road" && roadStatus === "loading") return { step: 1, key: "measuring" };
    if (!customer.name.trim()) return { step: 2, key: "name" };
    if (!PHONE.test(customer.phone.trim())) return { step: 2, key: customer.phone.trim() ? "phoneInvalid" : "phone" };
    if (isRoadService && !placesConfirmed) return { step: 2, key: "confirmPlaces" };
    return null;
  };

  /**
   * Sends the booking: saves it in MongoDB (/api/bookings), then opens WhatsApp
   * so the team hears about it straight away. WhatsApp opens even when the save
   * fails, so no booking is lost; the message carries the reference when it worked.
   */
  const handleWhatsApp = async () => {
    if (submitState === "saving") return;
    const missing = missingField();
    if (missing) {
      setFormError(missing.key);
      if (missing.step !== step) goToStep(missing.step);
      return;
    }
    setFormError(null);
    setSubmitState("saving");

    // Open the tab now, while this still counts as the customer's click:
    // browsers block pop-ups opened after waiting for the network.
    const waTab = window.open("", "_blank");

    // Rates can change while the page is open: re-check them, and price again if they moved.
    const fresh = await refreshPricing();
    let request = buildBookingRequest();
    const ratesMoved = fresh.config !== pricing;
    if (ratesMoved) {
      const q = noPrice || teamPrices ? null : quoteFor(service, road, vehicle.vehicleId, fresh.config);
      request = { ...request, grandTotal: q?.total ?? null, tripType: q?.method ?? null, pricingRevision: fresh.revision };
    }
    const saved = await saveBooking(request);
    // The server priced it at the live rates: that total is the one the customer and the team see.
    const priceChanged = saved !== null && saved.total !== null && saved.total !== request.grandTotal;
    // A ride it couldn't price (null) is one the team confirms: the message must not promise a total.
    if (saved && (saved.total !== null || isRoadService)) request = { ...request, grandTotal: saved.total };
    const ref = saved ? bookingRef(saved.id) : null;
    const url = whatsAppHref(contact.whatsapp, formatWhatsAppMessage(request, ref));

    setSavedRef(ref);
    setPriceUpdated(priceChanged || ratesMoved ? request.grandTotal : null);
    setSubmitState(saved ? "saved" : "notSaved");
    if (waTab) {
      waTab.location.assign(url);
      // WhatsApp opened in its own tab: this one moves on to the brand's confirmation.
      if (saved) router.push(confirmationHref(brand, ref, request.service, request.startDate));
    } else {
      window.location.assign(url); // pop-ups blocked: open WhatsApp here instead
    }
  };

  /* ── Stop helpers (Airport / A to B) ──────────────── */
  const addStop = () =>
    setService((prev) =>
      prev.kind === "transfer"
        ? { ...prev, stops: [...prev.stops, { id: nextStopId.current++, ...NO_PLACE }] }
        : prev
    );
  const removeStop = (id: number) => {
    resetChecks();
    setService((prev) => (prev.kind === "transfer" ? { ...prev, stops: prev.stops.filter((s) => s.id !== id) } : prev));
  };
  const updateStop = (id: number, name: string, coords: Coords | null) => {
    resetChecks();
    setService((prev) =>
      prev.kind === "transfer"
        ? { ...prev, stops: prev.stops.map((s) => (s.id === id ? { ...s, name, coords } : s)) }
        : prev
    );
  };

  /* ── Passenger cap from selected vehicle ─────────── */
  const passengerStepper = (
    <Stepper
      label={t("passengers")}
      value={vehicle.passengers}
      min={1}
      max={isCab ? cabMax : selectedVehicle.maxPassengers}
      onChange={(n) => setVehicle((prev) => ({ ...prev, passengers: n }))}
    />
  );

  /* ── Steps: vehicle → route & time → your details ── */
  const stepLabels = [t(service.kind === "transfer" ? "steps.ride" : "steps.vehicle"), t("steps.route"), t("steps.details")];
  /** Forward only once the steps before are complete: a mistake is shown where it's made. */
  const tryStep = (next: number) => {
    const missing = next > step ? missingField() : null;
    // The road may still be on its way: that isn't the customer's to fix.
    if (missing && missing.step < next && missing.key !== "measuring") {
      setFormError(missing.key);
      if (missing.step !== step) goToStep(missing.step);
      else if (missing.step === 0) panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setFormError(null);
    goToStep(next);
  };

  /* ── Shared field blocks ─────────────────────────── */
  const pickupInput = (
    <OSMInput
      label={t("pickup")}
      icon={MapPin}
      showGPS
      // A new tab starts with an empty field.
      key={`pickup-${activeTab}`}
      defaultValue={service.pickup.name}
      mustChoose={{ chosen: service.pickup.coords !== null }}
      suggestion={cityServiceOf(service) === "airport" ? AIRPORT_PLACE : undefined}
      onType={(text) => setPickup({ name: text, coords: null })}
      onSelect={(c, n) => setPickup({ name: n, coords: c })}
    />
  );

  /** Where to, with the distance and time under it, so a wrong place shows at once. */
  const destinationInput = (service.kind === "transfer" || service.kind === "hourly") && (
    <OSMInput
      label={t(service.kind === "hourly" ? "hire.where" : "destination")}
      icon={Navigation}
      key={`dropoff-${activeTab}`}
      defaultValue={service.dropoff.name}
      mustChoose={{ chosen: service.dropoff.coords !== null }}
      suggestion={cityServiceOf(service) === "airport" ? AIRPORT_PLACE : undefined}
      onType={(text) => setDropoff({ name: text, coords: null })}
      onSelect={(c, n) => setDropoff({ name: n, coords: c })}
    >
      {road ? (
        <p className="flex items-center gap-2 text-sm font-bold text-foreground" aria-live="polite">
          <Navigation className={`w-3.5 h-3.5 ${cx.amber}`} aria-hidden="true" /> {roadText(road)}
        </p>
      ) : roadStatus === "loading" ? (
        <p className="text-sm font-semibold text-foreground/80" aria-live="polite">{t("noPrice.measuring")}</p>
      ) : null}
    </OSMInput>
  );

  // Typed, but not in the list: they can still send it, and the team finds the place.
  const askTeamBox = unplaced && (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/40 p-4 text-sm font-semibold text-foreground">
      <input type="checkbox" checked={askTeam} onChange={(e) => setAskTeam(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-primary" />
      <span>{t("askTeam.label")}<span className="block text-sm font-medium text-foreground/80">{t("askTeam.hint")}</span></span>
    </label>
  );

  /** The last look before sending: the places, the distance, the day and the price. */
  const finalCheck = isRoadService && (
    <div className="mb-6 rounded-xl border border-primary/40 bg-primary/5 p-4 sm:p-5">
      <p className="text-sm font-extrabold text-foreground">{t("check.title")}</p>
      <dl className="mt-3 space-y-2 text-sm">
        {([
          ...(area ? [[t("area.label"), t(`area.${area}`)]] : []),
          [t("pickup"), service.pickup.name],
          ...(service.kind === "transfer" ? service.stops.filter((s) => s.name.trim()).map((s, i) => [t("stop", { number: i + 1 }), s.name]) : []),
          ...(service.kind === "transfer" || (service.kind === "hourly" && hireLeaves) ? [[t("destination"), service.dropoff.name]] : []),
          ...(road ? [[t("check.road"), roadText(road)]] : []),
          [t("check.car"), [carText, tripChoice === "rideMode" ? t(`rideMode.${tripQuote ? (tripQuote.method === "cab" ? "cab" : "private") : rideMode}`) : null].filter(Boolean).join(" · ")],
          ...(service.kind === "hourly" ? [keepsDays(service) ? [t("days"), String(service.days)] : [t("duration"), t("hours", { count: service.hours })]] : []),
          [t("check.when"), [service.date && format.dateTime(new Date(`${service.date}T00:00:00`), { dateStyle: "medium" }), service.time].filter(Boolean).join(", ")],
          ...(service.kind === "transfer" && service.returnTrip
            ? [[t("returnTrip"), [service.returnDate && format.dateTime(new Date(`${service.returnDate}T00:00:00`), { dateStyle: "medium" }), service.returnTime].filter(Boolean).join(", ")]]
            : []),
          [t("totalEstimate"), total === null ? priceMessage : `${format.number(total)} ${t("currency")}`],
          ...(caution ? [[t("caution.label"), caution]] : []),
        ] as [string, string][]).map(([term, value], i) => (
          <div key={i} className="flex items-baseline justify-between gap-4">
            <dt className="shrink-0 text-sm font-semibold text-foreground/80">{term}</dt>
            <dd className="text-right font-bold text-foreground [overflow-wrap:anywhere]">{value || "—"}</dd>
          </div>
        ))}
      </dl>
      {caution && <p className="mt-3 text-sm font-semibold text-foreground">{t("caution.hint")}</p>}
      {daysText && <p className="mt-3 text-sm font-semibold text-foreground">{daysText}</p>}
      {lateNote && <p className="mt-3 text-sm font-semibold text-foreground">{lateNote}</p>}
      {step === 2 && map && <div className="mt-4">{map}</div>}
      <label className="mt-4 flex cursor-pointer items-start gap-3 border-t border-primary/20 pt-4 text-sm font-bold text-foreground">
        <input type="checkbox" checked={placesConfirmed} onChange={(e) => setPlacesConfirmed(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-primary" />
        <span>{t("check.question")}<span className="block font-semibold text-foreground/80">{t("check.yes")}</span></span>
      </label>
    </div>
  );

  const renderDateTime = (
    value: Schedule,
    onChange: (changes: Partial<Schedule>) => void
  ) => (
    <div className="grid grid-cols-1 min-[440px]:grid-cols-2 gap-4">
      {/* Date */}
      <div className="space-y-2">
        <Label className={cx.label}>{t("date")}</Label>
        <div className="relative">
          <IconSlot icon={Calendar} />
          <Input
            type="date"
            min={nowInRwanda().slice(0, 10)}
            suppressHydrationWarning
            aria-label={t("date")}
            value={value.date}
            onChange={(e) => onChange({ date: e.target.value })}
            className={`${cx.input} pl-12 h-12 2xl:h-14`}
          />
        </div>
      </div>
      {/* Time */}
      <div className="space-y-2">
        <Label className={cx.label}>{t("time")}</Label>
        <div className="relative">
          <IconSlot icon={Clock} />
          <Input
            type="time"
            aria-label={t("time")}
            value={value.time}
            onChange={(e) => onChange({ time: e.target.value })}
            className={`${cx.input} pl-12 h-12 2xl:h-14`}
          />
        </div>
      </div>
    </div>
  );

  const renderLuggage = (value: string, onChange: (id: string) => void) => (
    <div className="space-y-2">
      <Label htmlFor="bf-luggage" className={cx.label}>{t("luggage")}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="bf-luggage" className="h-14 bg-card border border-border rounded-xl text-sm font-semibold shadow-sm shadow-black/[0.02] hover:border-muted-foreground/40 focus:ring-4 focus:ring-primary/10 focus:border-primary">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="rounded-xl border border-border shadow-xl shadow-black/10">
          {luggageOptions.map((l) => (
            <SelectItem key={l.id} value={l.id} className="rounded-lg font-medium text-sm">
              {l.icon} {l.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  const renderReturnSwitch = (on: boolean, onToggle: () => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className={`w-full flex items-center justify-between px-5 h-14 rounded-xl border transition-all ${
        on ? cx.amberBorder : "border-border/80 bg-muted/40 hover:border-muted-foreground/40"
      }`}
    >
      <div className="flex items-center gap-3">
        <Repeat2 className={`w-4 h-4 ${on ? cx.amber : "text-muted-foreground"}`} aria-hidden="true" />
        <span className="text-sm font-extrabold text-foreground/80">
          {t("returnTrip")}
        </span>
      </div>
      {/* Visual toggle */}
      <div
        aria-hidden="true"
        className={`w-10 h-5 rounded-full relative transition-colors ${on ? "bg-primary" : "bg-muted"}`}
      >
        <div
          className={`absolute top-0.5 w-4 h-4 rounded-full bg-card shadow transition-transform ${
            on ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </div>
    </button>
  );

  const renderDays = (days: number, date: string, onChange: (days: number) => void) => {
    const end = lastDay(date, days);
    return (
      <div className="space-y-2">
        <Stepper label={t("days")} value={days} min={1} max={MAX_DAYS} onChange={onChange} />
        {end && (
          <p className="text-sm font-semibold text-foreground/80">
            {t("daysUntil", { date: format.dateTime(new Date(`${end}T00:00:00`), { dateStyle: "medium" }) })}
          </p>
        )}
      </div>
    );
  };

  const isHourly = service.kind === "hourly";

  const tabBar = (
    <TabsList className={`grid w-full h-auto bg-muted/70 p-1 ${tabs.length > 3 ? "grid-cols-2 gap-1 rounded-3xl @lg:grid-cols-4 @lg:rounded-full" : "grid-cols-3 rounded-full"}`}>
      {tabs.map((tab) => (
        <TabsTrigger
          key={tab.id}
          value={tab.id}
          className="rounded-full h-12 short:h-9 px-1 whitespace-normal leading-tight text-sm font-extrabold text-foreground/80
            data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-sm"
        >
          {tab.label}
        </TabsTrigger>
      ))}
    </TabsList>
  );

  /** Driver hire and Self-drive: hours, or days for a self-drive car that leaves Kigali. */
  const howLong = service.kind === "hourly" && (keepsDays(service) ? renderDays(service.days, service.date, (days) => patch("hourly", { days })) : (
    <div className="space-y-2">
      <Label htmlFor="bf-duration" className={cx.label}>{t("duration")}</Label>
      <Select value={service.hours} onValueChange={(v) => patch("hourly", { hours: v })}>
        <SelectTrigger id="bf-duration" className="h-14 bg-card border border-border rounded-xl text-sm font-semibold shadow-sm shadow-black/[0.02] hover:border-muted-foreground/40 focus:ring-4 focus:ring-primary/10 focus:border-primary">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="rounded-xl border border-border shadow-xl shadow-black/10">
          {HIRE_HOUR_OPTIONS.map((h) => (
            <SelectItem key={h} value={String(h)} className="rounded-lg font-medium text-sm">
              {t("hours", { count: h })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  ));

  const offeredVehicles = VEHICLES.filter((v) => isOffered(v.id, pricing));
  /** What the price covers. Laptops: under the total. Phones: at the end of the step. */
  const priceNotes = (priceNote || electricAway || (caution && !isRoadService)) && (
    <>
      {priceNote && <p>{priceNote}</p>}
      {electricAway && <p>{t("electricAway")}</p>}
      {/* A ride or hire explains the caution in its last check. */}
      {caution && !isRoadService && <p>{t("caution.hint")}</p>}
    </>
  );
  // A "missing field" note disappears as soon as the field is filled in.
  const missingNow = formError ? missingField() : null;
  const shownError = missingNow && missingNow.step <= step ? t(`required.${missingNow.key}`, { service: t(`rideMode.${rideMode}`) }) : null;

  /* ── Render ───────────────────────────────────────── */
  return (
    <div ref={panelRef} className="@container flex h-full w-full flex-col scroll-mt-4">
        <Tabs
          value={activeTab}
          className="flex-1 flex flex-col min-h-0"
          onValueChange={(v) => switchTab(v as TabId)}
        >
          {/* ── Tab bar ── */}
          <div className="px-4 sm:px-10 short:px-6 pt-4 sm:pt-6 short:pt-2 flex-shrink-0">
            {tabBar}
          </div>

          {requestTab ? (
            /* ── Corporate, package or custom itinerary: a form of its own ── */
            <BookingRequestForm key={requestTab} kind={requestTab} brand={brand} experiences={experiences} params={params} />
          ) : (
          <>
          {/* ── Step progress ── */}
          <nav aria-label={t("steps.label")} className="px-4 sm:px-10 short:px-6 pt-5 short:pt-2 flex-shrink-0">
            <ol className="grid grid-cols-3 gap-2 sm:gap-3">
              {stepLabels.map((label, i) => (
                <li key={label}>
                  <button
                    type="button"
                    onClick={() => tryStep(i)}
                    aria-current={i === step ? "step" : undefined}
                    className="w-full text-left rounded-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15"
                  >
                    <span
                      aria-hidden="true"
                      className={`block h-1 rounded-full transition-colors duration-300 ${
                        i <= step ? "bg-primary" : "bg-muted"
                      }`}
                    />
                    <span
                      className={`mt-2 flex items-baseline gap-1.5 text-sm font-extrabold ${
                        i === step ? "text-primary" : "text-foreground/80"
                      }`}
                    >
                      <span className="tabular-nums">{i + 1}</span>
                      <span className="leading-tight">{label}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          {/* ── Step body ── */}
          <div className="px-4 py-5 sm:p-10 short:px-6 short:py-2 flex-1">

            {/* ══ STEP 1 · VEHICLE ══ */}
            <div hidden={step !== 0}>
              <div className="space-y-6 short:space-y-2">
                {service.kind === "hourly" ? (
                  <div className="grid items-start gap-6 @2xl:grid-cols-2 @2xl:gap-4">{hireToggle}{areaToggle}</div>
                ) : service.kind === "transfer" ? (
                  <div className="grid items-start gap-6 @2xl:grid-cols-[3fr_2fr] @2xl:gap-4">{rideToggle}{areaToggle}</div>
                ) : null}
                {isCab && (
                  <div className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm font-medium text-foreground">
                    <p className="font-extrabold">{t("rideMode.cabTitle")}</p>
                    <p>{t("rideMode.cabPromise")}</p>
                    <p>{t("rideMode.cabExplain", { km: pricing.outOfTown.taxiMaxKm })}</p>
                  </div>
                )}
                {/* ══ VEHICLE SELECTOR (not for a cab: we pick the car) ══ */}
                <div hidden={isCab} className="space-y-3 short:space-y-2">
                  <div className="flex items-center justify-between gap-4">
                    <Label className={cx.label}>{t("fleetLabel")}</Label>
                    <div className="hidden w-72 short:block">{passengerStepper}</div>
                  </div>
                  {/* One list, divided by hairlines. Phones: only the names, and the chosen car's details open under its row. */}
                  <div className="grid grid-cols-2 @xl:grid-cols-4 overflow-hidden rounded-xl border border-border bg-card shadow-sm shadow-black/[0.02]" role="radiogroup" aria-label={t("fleetGroupLabel")}>
                    {offeredVehicles.map((v, i) => {
                      const isSelected = vehicle.vehicleId === v.id;
                      const unavailable = selfDriving && !v.selfDrive;
                      const label = vehicleLabels[v.id];
                      const seats = (
                        <span className="flex shrink-0 items-center gap-1.5 text-sm font-bold text-foreground">
                          <Users className="w-3 h-3" aria-hidden="true" />
                          {t("seats", { count: v.maxPassengers })}
                        </span>
                      );
                      const details = (
                        <>
                          <span className="block text-sm text-foreground/80 font-medium leading-tight">{label?.models}</span>
                          <span className="block text-sm text-foreground/80 font-medium leading-tight">{t("comfort", { level: label?.comfort ?? "" })}</span>
                          {!v.selfDrive && <span className="mt-1 short:mt-0.5 block text-sm font-extrabold leading-tight text-primary">{t("chauffeurOnlyBadge")}</span>}
                        </>
                      );
                      return (
                        <React.Fragment key={v.id}>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            aria-describedby={isSelected ? "bf-car-details" : undefined}
                            disabled={unavailable}
                            onClick={() => chooseVehicle(v.id)}
                            style={{ order: i * 2 }}
                            className={`relative -mb-px -mr-px flex min-h-12 flex-col justify-center border-b border-r border-border px-3 py-2 text-left transition-colors @xl:justify-start @xl:p-4 short:p-2.5 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-primary/40 disabled:cursor-not-allowed ${
                              isSelected ? "bg-primary/[0.07] shadow-[inset_0_0_0_2px_var(--color-primary)]" : "enabled:hover:bg-muted/40"
                            }`}
                          >
                            <span className={`flex w-full items-center justify-between gap-2 ${unavailable ? "opacity-50" : ""}`}>
                              <span className="text-sm font-extrabold leading-tight text-foreground">{label?.name ?? v.id}</span>
                              {isSelected && <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden="true" />}
                            </span>
                            {unavailable && <span className="text-sm font-medium leading-tight text-foreground/80 @xl:hidden">{t("chauffeurOnlyBadge")}</span>}
                            <span className={`mt-1.5 short:mt-1 hidden space-y-0.5 @xl:block ${unavailable ? "opacity-50" : ""}`}>{seats}{details}</span>
                          </button>
                          {isSelected && (
                            <div id="bf-car-details" style={{ order: (i | 1) * 2 + 1 }} className="col-span-2 flex items-start justify-between gap-4 border-b border-border bg-primary/[0.04] px-3 py-2.5 @xl:hidden">
                              <div>{details}</div>
                              {seats}
                            </div>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>

                {/* ══ PASSENGERS ══ */}
                <div className={`grid gap-4 @sm:grid-cols-2 ${isCab ? "" : "short:hidden"}`}>{passengerStepper}</div>
              </div>
            </div>

            {/* ══ STEP 2 · ROUTE & TIME ══ */}
            {/* Steps stay mounted when hidden, so typed places are kept when going back. Tablets keep one column, for a wide map. */}
            <div hidden={step !== 1}>
              <div className="grid gap-8 lg:@3xl:grid-cols-2 lg:@3xl:gap-10 items-start">
                <div className="space-y-6">
                  {/* ══ CITY TAB (Airport · A to B) and TOUR TAB ══ */}
                  <div className="space-y-6" hidden={activeTab !== "city" && activeTab !== "tour"}>
                    {(service.kind === "transfer" || service.kind === "tour") && (
                      <>
                        {/* Tour: with a driver or self-drive (a ride's type was chosen in step 1) */}
                        {tripChoice === "driver" && driverToggle}

                        {/* Tour picked on the Tours page */}
                        {service.kind === "tour" && service.tourId && (
                          <div className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl ${cx.amberBorder}`}>
                            <div className="flex items-center gap-3 min-w-0">
                              <MapIcon className={`w-4 h-4 flex-shrink-0 ${cx.amber}`} aria-hidden="true" />
                              <div className="min-w-0">
                                <p className={cx.label}>{t("selectedTour")}</p>
                                <p className="text-sm font-bold text-foreground truncate">{tourTitle(service.tourId)}</p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => patch("tour", { tourId: "" })}
                              aria-label={t("removeTour")}
                              className="w-12 h-12 flex-shrink-0 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-card transition-colors"
                            >
                              <Minus className="w-4 h-4" aria-hidden="true" />
                            </button>
                          </div>
                        )}

                        {pickupInput}
                        {service.kind === "tour" && askTeamBox}

                        {service.kind === "transfer" && (
                          <>
                            {/* Extra stops */}
                            {service.stops.map((stop, i) => (
                              <div key={stop.id} className="flex gap-2">
                                <div className="flex-1">
                                  <OSMInput
                                    label={t("stop", { number: i + 1 })}
                                    icon={MapPin}
                                    mustChoose={{ chosen: stop.coords !== null }}
                                    onType={(text) => updateStop(stop.id, text, null)}
                                    onSelect={(c, n) => updateStop(stop.id, n, c)}
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeStop(stop.id)}
                                  aria-label={t("removeStop", { number: i + 1 })}
                                  className="mt-8 w-14 h-14 rounded-xl border border-border bg-card flex items-center justify-center
                                    text-muted-foreground hover:text-destructive hover:border-destructive/30 transition-colors flex-shrink-0"
                                >
                                  <Minus className="w-4 h-4" aria-hidden="true" />
                                </button>
                              </div>
                            ))}

                            {destinationInput}
                            {cabBecamePrivate}
                            {areaFix}
                            {airportFix}
                            {askTeamBox}

                            <button
                              type="button"
                              onClick={addStop}
                              className="w-full h-11 rounded-xl border border-dashed border-muted-foreground/40 flex items-center justify-center gap-2
                                text-sm font-extrabold text-foreground/80
                                hover:border-primary hover:text-primary transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" aria-hidden="true" /> {t("addStop")}
                            </button>

                            {/* Airport: flight number */}
                            <AnimatePresence>
                              {service.serviceType === "airport" && (
                                <motion.div
                                  initial={{ opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: "auto" }}
                                  exit={{ opacity: 0, height: 0 }}
                                  className="space-y-2 overflow-hidden"
                                >
                                  <Label className={cx.label}>{t("flightNumber")}</Label>
                                  <div className="relative">
                                    <IconSlot icon={Hash} />
                                    <Input
                                      value={service.flightNumber}
                                      onChange={(e) => patch("transfer", { flightNumber: e.target.value.toUpperCase() })}
                                      className={`${cx.input} pl-12`}
                                      placeholder={t("flightPlaceholder")}
                                    />
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </>
                        )}
                      </>
                    )}
                  </div>

                  {!isHourly && map}

                  {/* ══ HIRE A CAR TAB: with our driver, or self-drive ══ */}
                  <TabsContent value="hourly" className="space-y-6 mt-0">
                    {service.kind === "hourly" && (
                      <>
                        {pickupInput}

                        {hireLeaves ? destinationInput : (
                          <p className="text-sm font-semibold text-foreground/80">
                            {t("hire.includedKm", { km: format.number(Math.round(parseInt(service.hours, 10) * pricing.hourly.kmPerHour)) })}
                          </p>
                        )}
                        {areaFix}
                        {askTeamBox}
                        {step < 2 && map}
                        {howLong}
                      </>
                    )}
                  </TabsContent>

                  {/* ══ COUNTRY (TRIPS) TAB ══ */}
                  <TabsContent value="country" className="space-y-6 mt-0">
                    {service.kind === "trip" && (
                      <>
                        {pickupInput}

                        {/* Destination search */}
                        <div className="space-y-2 relative">
                          <Label className={cx.label}>{t("destination")}</Label>
                          <div className="relative">
                            <IconSlot icon={Search} />
                            <Input
                              value={tripSearch}
                              onChange={(e) => setTripSearch(e.target.value)}
                              onFocus={() => setShowTripDropdown(true)}
                              onBlur={() => setTimeout(() => setShowTripDropdown(false), 200)}
                              aria-label={t("tripSearchLabel")}
                              className={`${cx.input} pl-12`}
                              placeholder={t("tripSearchPlaceholder")}
                            />
                          </div>
                          <AnimatePresence>
                            {showTripDropdown && (
                              <motion.ul
                                role="listbox"
                                aria-label={t("tripListLabel")}
                                initial={{ opacity: 0, y: -10 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -10 }}
                                className="absolute z-50 w-full bg-card rounded-xl ring-1 ring-black/5 shadow-xl shadow-black/10 mt-2 p-1 max-h-60 overflow-y-auto"
                              >
                                {filteredTrips.map((s) => (
                                  <li
                                    key={s.id}
                                    role="option"
                                    aria-selected={service.destinationId === s.id}
                                    onMouseDown={() => {
                                      setTripSearch(s.title);
                                      patch("trip", { destinationId: s.id });
                                      setShowTripDropdown(false);
                                    }}
                                    className="px-3 py-3 rounded-lg hover:bg-primary/5 cursor-pointer transition-colors"
                                  >
                                    <div className="flex justify-between items-center">
                                      <div>
                                        <p className="text-sm font-bold uppercase text-foreground">{s.title}</p>
                                        <p className={`text-sm font-bold ${cx.amber} uppercase`}>{s.region}</p>
                                      </div>
                                      <div className="text-right">
                                        <p className="text-sm font-extrabold text-foreground/80">{t("from")}</p>
                                        <p className="text-sm font-extrabold text-foreground">
                                          {format.number(destinationPrice(s.id, vehicle.vehicleId, { withDriver }, pricing) ?? 0)}
                                          <span className={`${cx.amber} ml-1`}>{t("currency")}</span>
                                        </p>
                                      </div>
                                    </div>
                                  </li>
                                ))}
                              </motion.ul>
                            )}
                          </AnimatePresence>
                        </div>

                        {driverToggle}
                      </>
                    )}
                  </TabsContent>
                </div>

                {/* ══ WHEN, AND WHAT EACH SERVICE NEEDS ══ */}
                <div className="space-y-8">
                  {suggested && suggestedPrice && (
                    <div role="status" className="space-y-3 rounded-xl border border-border bg-muted/40 p-4 text-sm font-medium text-foreground">
                      <p>
                        <span className="block font-extrabold">{t("suggest.title", { vehicle: vehicleName(suggested.id), price: `${format.number(suggestedPrice)} ${t("currency")}` })}</span>
                        {t(`suggest.${suggested.why}`)}
                      </p>
                      <button
                        type="button"
                        onClick={() => chooseVehicle(suggested.id)}
                        className="h-11 rounded-xl border border-primary bg-card px-4 font-extrabold text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15"
                      >
                        {t("suggest.choose")}
                      </button>
                    </div>
                  )}
                  {renderDateTime(service, setSchedule)}
                  {isPast(service) && (
                    <p role="alert" className="rounded-xl border border-destructive/50 bg-destructive/5 px-4 py-3 text-sm font-semibold text-destructive">{t("required.past")}</p>
                  )}
                  {lateNote && !isPast(service) && (
                    <p role="status" className="rounded-xl border border-secondary bg-secondary/10 px-4 py-3 text-sm font-semibold text-foreground">{lateNote}</p>
                  )}

                  {(service.kind === "tour" || service.kind === "trip") &&
                    renderDays(service.days, service.date, (days) => patch(service.kind, { days }))}

                  {(service.kind === "transfer" || service.kind === "trip") &&
                    renderLuggage(service.luggage, (luggage) => patch(service.kind, { luggage }))}

                  {/* Airport / A to B: a return ride at its own date and time */}
                  {service.kind === "transfer" && (
                    <div className="space-y-4">
                      {renderReturnSwitch(service.returnTrip, () => patch("transfer", { returnTrip: !service.returnTrip }))}
                      <AnimatePresence>
                        {service.returnTrip && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden"
                          >
                            {renderDateTime(
                              { date: service.returnDate, time: service.returnTime },
                              (c) => patch("transfer", {
                                ...(c.date !== undefined && { returnDate: c.date }),
                                ...(c.time !== undefined && { returnTime: c.time }),
                              })
                            )}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* What Private means. A cab said so in step 1. */}
                  {tripChoice === "rideMode" && !isCab && (
                    <p className="text-sm font-semibold text-foreground/80">
                      {t("rideMode.privateExplain", { km: pricing.outOfTown.taxiMaxKm, hours: pricing.hourly.minBilledHours })}
                    </p>
                  )}

                  {daysText && <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm font-semibold text-foreground" aria-live="polite">{daysText}</p>}

                  {/* Trips: the car brings the customer back at the end */}
                  {service.kind === "trip" &&
                    renderReturnSwitch(service.returnTrip, () => patch("trip", { returnTrip: !service.returnTrip }))}
                </div>
              </div>
            </div>

            {/* ══ STEP 3 · YOUR DETAILS ══ */}
            <div hidden={step !== 2}>
              {finalCheck}
              <div className="grid gap-6 @3xl:grid-cols-2 @3xl:gap-10 items-start">
                <div className="space-y-6">
                  {/* ══ CONTACT ══ */}
                  <CollapsibleSection title={t("contactSection")} defaultOpen>
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label className={cx.label}>{t("fullName")}</Label>
                        <div className="relative">
                          <IconSlot icon={User} />
                          <Input
                            value={customer.name}
                            onChange={(e) => setCustomerField("name", e.target.value)}
                            className={`${cx.input} pl-12`}
                            placeholder={t("namePlaceholder")}
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label className={cx.label}>{t("phone")}</Label>
                        <div className="relative">
                          <IconSlot icon={Phone} />
                          <Input
                            type="tel"
                            value={customer.phone}
                            onChange={(e) => setCustomerField("phone", e.target.value)}
                            className={`${cx.input} pl-12`}
                            placeholder={t("phonePlaceholder")}
                          />
                        </div>
                      </div>
                    </div>
                  </CollapsibleSection>
                </div>
                <div className="space-y-6">
                  {/* ══ ACCOMMODATION ══ */}
                  <CollapsibleSection title={t("accommodation")}>
                    <div className="space-y-2">
                      <Label className={cx.label}>{t("hotelLabel")}</Label>
                      <div className="relative">
                        <IconSlot icon={Hotel} />
                        <Input
                          value={customer.hotel}
                          onChange={(e) => setCustomerField("hotel", e.target.value)}
                          className={`${cx.input} pl-12`}
                          placeholder={t("hotelPlaceholder")}
                        />
                      </div>
                    </div>
                  </CollapsibleSection>

                  {/* ══ SPECIAL REQUESTS (on an hourly hire: planned activities too) ══ */}
                  <CollapsibleSection
                    key={isHourly ? "hourly-notes" : "notes"}
                    title={isHourly ? t("hourlyNotesSection") : t("notesSection")}
                    defaultOpen={isHourly}
                  >
                    <div className="space-y-2">
                      <div className="relative">
                        <div className="absolute left-0 top-0 h-14 w-12 flex items-center justify-center pointer-events-none z-10">
                          <MessageSquare className={`w-4 h-4 ${cx.amber}`} aria-hidden="true" />
                        </div>
                        <Textarea
                          value={customer.notes}
                          onChange={(e) => setCustomerField("notes", e.target.value)}
                          aria-label={isHourly ? t("hourlyNotesSection") : t("notesSection")}
                          className="pl-12 pt-4 min-h-[100px] bg-card border border-border rounded-xl
                            text-sm font-medium text-foreground placeholder:text-muted-foreground
                            focus-visible:ring-4 focus-visible:ring-primary/10 focus-visible:ring-offset-0 focus-visible:border-primary resize-none"
                          placeholder={isHourly ? t("activitiesPlaceholder") : t("notesPlaceholder")}
                        />
                      </div>
                    </div>
                  </CollapsibleSection>
                </div>
              </div>
            </div>

            {priceNotes && <div className="mt-6 space-y-2 border-t border-border pt-4 text-sm font-semibold text-foreground/80 @xl:hidden">{priceNotes}</div>}
          </div>{/* end step body */}

          {/* ── Footer: price + step controls (sticks to the bottom of the screen) ── */}
          <div className="sticky bottom-0 z-20 px-4 py-3 sm:px-10 sm:py-4 short:px-6 short:py-2 border-t border-border bg-background/95 backdrop-blur-sm flex-shrink-0">
            <div className="flex flex-col gap-2.5 @xl:flex-row @xl:items-center @xl:gap-6 @2xl:gap-8">
              {/* Grand total only — the cost make-up is never shown to customers */}
              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-end gap-4 @xl:flex-col @xl:items-start @xl:gap-0 @2xl:flex-row @2xl:justify-start @2xl:items-baseline @2xl:gap-4">
                  <span className={`text-sm font-extrabold text-foreground/80 ${total === null ? "sr-only @xl:not-sr-only" : ""}`}>
                    {t("totalEstimate")}
                  </span>
                  {total === null ? (
                    <span className="text-sm font-bold text-foreground/80">
                      {priceMessage}
                    </span>
                  ) : (
                    <span className="text-2xl @2xl:text-3xl 2xl:text-4xl font-extrabold text-foreground tracking-tighter">
                      {format.number(total)}{" "}
                      <span className={`text-sm ${cx.amber}`}>{t("currency")}</span>
                    </span>
                  )}
                </div>
                {priceNotes && <div className="mt-1 hidden space-y-1 text-sm font-semibold leading-snug text-foreground/80 @xl:block">{priceNotes}</div>}
                {caution && (
                  <p className="mt-1 flex items-baseline justify-between gap-4 text-sm font-extrabold text-foreground @xl:justify-start @xl:gap-2">
                    <span>{t("caution.label")}</span><span className="shrink-0">{caution}</span>
                  </p>
                )}
              </div>

              <div className="flex gap-3 @xl:flex-shrink-0">
                {step > 0 && (
                  <button
                    type="button"
                    onClick={() => goToStep(step - 1)}
                    className="h-14 short:h-11 px-5 inline-flex items-center justify-center rounded-xl border border-border bg-card
                      text-foreground font-extrabold text-sm hover:border-muted-foreground/40 transition-colors
                      focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15"
                  >
                    <ArrowLeft className="mr-2 w-4 h-4" aria-hidden="true" />
                    {t("steps.back")}
                  </button>
                )}
                {step < LAST_STEP ? (
                  <button
                    type="button"
                    onClick={() => tryStep(step + 1)}
                    className="flex-1 @xl:flex-none @2xl:min-w-[220px] h-14 short:h-11 px-6 inline-flex items-center justify-center rounded-xl
                      bg-primary hover:bg-primary-hover text-white font-extrabold text-sm
                      shadow-lg shadow-black/10 transition-colors duration-300
                      focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30"
                  >
                    {t("steps.next")}: {stepLabels[step + 1]}
                    <ArrowRight className="ml-3 w-4 h-4" aria-hidden="true" />
                  </button>
                ) : (
                  <Button
                    onClick={handleWhatsApp}
                    disabled={submitState === "saving"}
                    className="flex-1 min-w-0 whitespace-normal leading-tight px-4 @xl:flex-none @2xl:min-w-[260px] h-14 short:h-11 bg-foreground hover:bg-primary text-white font-extrabold
                      text-sm rounded-xl shadow-lg shadow-black/10 transition-colors duration-300
                      focus-visible:ring-4 focus-visible:ring-primary/30 focus-visible:ring-offset-0"
                  >
                    {submitState === "saving" ? t("submitting") : t("submit")}
                    {submitState === "saving"
                      ? <Loader2 className="ml-3 w-4 h-4 animate-spin" aria-hidden="true" />
                      : <ArrowRight className="ml-3 w-4 h-4" aria-hidden="true" />}
                  </Button>
                )}
              </div>
            </div>

            {/* What's missing, or how the last send went */}
            <div aria-live="polite" className="empty:hidden mt-3 text-sm font-semibold">
              {shownError ? (
                <p className="text-destructive">{shownError}</p>
              ) : submitState === "saved" && savedRef ? (
                <>
                  {priceUpdated !== null && (
                    <p className="text-foreground">{t("priceUpdated", { total: `${format.number(priceUpdated)} ${t("currency")}` })}</p>
                  )}
                  <p className={cx.amber}>{t("submitSaved", { ref: savedRef })}</p>
                </>
              ) : submitState === "notSaved" ? (
                <p className="text-muted-foreground">{t("submitNotSaved")}</p>
              ) : null}
            </div>
          </div>
          </>
          )}

        </Tabs>
    </div>
  );
}
