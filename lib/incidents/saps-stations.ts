import data from "@/lib/incidents/saps-stations.json";
import type { NearestSapsStation } from "@/lib/incidents/types";

export type SapsStationRecord = { name: string; lat: number; lon: number };

const STATIONS = data.stations as SapsStationRecord[];

/** Which dataset is bundled: "seed" until the full SAPS GIS list replaces it. */
export const SAPS_DATASET = data.dataset as string;

const EARTH_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle (straight-line) distance in km. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function directionsUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
}

export function findNearestSapsStations(
  lat: number,
  lon: number,
  limit = 3,
  stations: readonly SapsStationRecord[] = STATIONS
): NearestSapsStation[] {
  return stations
    .map((s) => ({ s, km: haversineKm(lat, lon, s.lat, s.lon) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, Math.max(0, limit))
    .map(({ s, km }) => ({
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      distanceKm: Math.round(km * 10) / 10,
      directionsUrl: directionsUrl(s.lat, s.lon),
      phone: null,
      address: null,
      emergencyFallback: "10111" as const,
    }));
}

export type OsmEnrichment = { name: string; lat: number; lon: number; phone: string | null; address: string | null };

const norm = (s: string) => s.toLowerCase().replace(/\b(saps|police|station|south african)\b/g, "").replace(/[^a-z0-9]/g, "");

/** Adds phone/address only where an OSM station clearly matches (same name or within 400 m). */
export function enrichStations(stations: NearestSapsStation[], osm: OsmEnrichment[]): NearestSapsStation[] {
  return stations.map((s) => {
    const match = osm.find((o) => {
      if (norm(o.name) && norm(o.name) === norm(s.name)) return true;
      const dLat = (o.lat - s.lat) * 111;
      const dLon = (o.lon - s.lon) * 111 * Math.cos((s.lat * Math.PI) / 180);
      return Math.hypot(dLat, dLon) < 0.4;
    });
    return match ? { ...s, phone: match.phone ?? s.phone, address: match.address ?? s.address } : s;
  });
}

