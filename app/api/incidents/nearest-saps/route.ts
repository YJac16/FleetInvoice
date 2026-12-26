import { NextResponse } from "next/server";

import { enrichStations, findNearestSapsStations, type OsmEnrichment } from "@/lib/incidents/saps-stations";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const SOURCE_NOTE =
  "Distances are straight-line, not driving distance. Station phone and address may be unavailable; in an emergency call 10111.";
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const OVERPASS_TIMEOUT_MS = 3000;

type Enrichment = OsmEnrichment;
const cache = new Map<string, { at: number; items: Enrichment[] }>();
const CACHE_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 500;

function gridKey(lat: number, lon: number) {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

function addressOf(tags: Record<string, string>): string | null {
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  const parts = [street, tags["addr:suburb"], tags["addr:city"]].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** One best-effort OSM lookup. Any failure (timeout, 504, bad JSON) returns []. */
async function fetchOverpass(lat: number, lon: number): Promise<Enrichment[]> {
  const key = gridKey(lat, lon);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.items;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), OVERPASS_TIMEOUT_MS);
  try {
    const query = `[out:json][timeout:3];nwr["amenity"="police"](around:10000,${lat},${lon});out center tags 30;`;
    const res = await fetch(OVERPASS_URL, {
      method: "POST",
      body: new URLSearchParams({ data: query }),
      signal: ctl.signal,
      headers: { "User-Agent": "goops-incident-lookup" },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      elements?: Array<{ lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }>;
    };
    const items: Enrichment[] = [];
    for (const el of json.elements ?? []) {
      const tags = el.tags ?? {};
      const la = el.lat ?? el.center?.lat;
      const lo = el.lon ?? el.center?.lon;
      if (la === undefined || lo === undefined || !tags.name) continue;
      items.push({ name: tags.name, lat: la, lon: lo, phone: tags.phone ?? tags["contact:phone"] ?? null, address: addressOf(tags) });
    }
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: Date.now(), items });
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });

  const url = new URL(request.url);
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  if (!url.searchParams.get("lat") || !url.searchParams.get("lon") || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ error: "lat and lon are required" }, { status: 400 });
  }

  const base = findNearestSapsStations(lat, lon, 3);
  const stations = enrichStations(base, await fetchOverpass(lat, lon));
  return NextResponse.json({ stations, emergencyFallback: "10111", sourceNote: SOURCE_NOTE });
}
