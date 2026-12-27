"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { useIsClient } from "@/lib/use-is-client";
import { MapContainer, TileLayer, Marker, Popup, useMap, Polyline } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { brand } from "@/tokens/colors";

const icon = L.icon({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

interface MapWidgetProps {
  pickupCoords?: [number, number] | null;
  dropoffCoords?: [number, number] | null;
  stopCoords?: [number, number][];
  routeCoords?: [number, number][];
  /** false on phones, where a finger on the map has to scroll the page. Two fingers still zoom. */
  dragging?: boolean;
}

function MapUpdater({ pickup, dropoff, line }: { pickup: [number, number] | null; dropoff: [number, number] | null; line: [number, number][] }) {
  const map = useMap();
  // The booking page's map changes height with the form beside it: fill the new space with tiles.
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  useEffect(() => {
    if (pickup && dropoff) {
      const bounds = L.latLngBounds([pickup, dropoff, ...line]);
      map.fitBounds(bounds, { padding: [36, 36] });
    } else if (pickup ?? dropoff) {
      map.flyTo((pickup ?? dropoff)!, 13);
    }
  }, [pickup, dropoff, line, map]);
  return null;
}

const NO_LINE: [number, number][] = [];

export default function MapWidget({ pickupCoords, dropoffCoords, stopCoords, routeCoords = NO_LINE, dragging = true }: MapWidgetProps) {
  const t = useTranslations("BookingForm");
  const isMounted = useIsClient();

  if (!isMounted) return <div className="w-full h-full bg-muted animate-pulse" />;

  return (
    <div className="w-full h-full relative overflow-hidden">
      <MapContainer 
        center={[-1.9441, 30.0619]} 
        zoom={13}
        dragging={dragging}
        style={{ height: "100%", width: "100%", zIndex: 1 }}
      >
        {/* OpenStreetMap standard tiles: free, no API key. Keep the attribution (required by the OSM tile usage policy). */}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
        />
        
        {pickupCoords && <Marker position={pickupCoords} icon={icon}><Popup>{t("pickup")}</Popup></Marker>}
        {dropoffCoords && <Marker position={dropoffCoords} icon={icon}><Popup>{t("destination")}</Popup></Marker>}
        {stopCoords?.map((at, i) => <Marker key={at.join()} position={at} icon={icon} opacity={0.75}><Popup>{t("stop", { number: i + 1 })}</Popup></Marker>)}
        
        {routeCoords.length > 0 && (
          <Polyline positions={routeCoords} color={brand.ink} weight={4} opacity={0.8} />
        )}

        <MapUpdater pickup={pickupCoords || null} dropoff={dropoffCoords || null} line={routeCoords} />
      </MapContainer>
    </div>
  );
}