"use client";

import { useQuery } from "@tanstack/react-query";
import { MapPin, Phone } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { NearestSapsStation } from "@/lib/incidents/types";

type Response = { stations: NearestSapsStation[]; emergencyFallback: string; sourceNote: string };

export async function fetchNearestSaps(lat: number, lon: number): Promise<Response> {
  const res = await fetch(`/api/incidents/nearest-saps?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);
  if (!res.ok) throw new Error("Could not load nearby police stations");
  return (await res.json()) as Response;
}

/** The 3 nearest SAPS stations for the captured GPS point. Manual entry stays available below. */
export function NearestSapsPanel({
  lat,
  lon,
  selectedName,
  onSelect,
}: {
  lat: number;
  lon: number;
  selectedName: string;
  onSelect: (s: NearestSapsStation) => void;
}) {
  const q = useQuery({
    queryKey: ["nearest-saps", lat.toFixed(3), lon.toFixed(3)],
    queryFn: () => fetchNearestSaps(lat, lon),
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });

  return (
    <div className="space-y-2" data-testid="nearest-saps">
      <h4 className="text-sm font-medium">Nearest police stations</h4>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Finding stations near you…</p>
      ) : q.isError || !q.data ? (
        <p className="text-sm text-muted-foreground">Could not load nearby stations. Enter the station below, or call 10111.</p>
      ) : (
        <>
          <ul className="space-y-2">
            {q.data.stations.map((s) => (
              <li key={`${s.name}-${s.lat}`} className="space-y-2 rounded-lg border p-3 text-sm" data-testid="saps-card">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{s.name}</p>
                    {s.address ? <p className="text-xs text-muted-foreground">{s.address}</p> : null}
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{s.distanceKm.toFixed(1)} km</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {s.phone ? (
                    <a className={cn(buttonVariants({ variant: "outline" }), "min-h-11")} href={`tel:${s.phone.replace(/\s+/g, "")}`}><Phone className="mr-1 size-4" aria-hidden />Call {s.phone}</a>
                  ) : (
                    <a className={cn(buttonVariants({ variant: "outline" }), "min-h-11")} href="tel:10111"><Phone className="mr-1 size-4" aria-hidden />Call SAPS 10111</a>
                  )}
                  <a className={cn(buttonVariants({ variant: "outline" }), "min-h-11")} href={s.directionsUrl} target="_blank" rel="noopener noreferrer"><MapPin className="mr-1 size-4" aria-hidden />Directions</a>
                  <Button type="button" className="min-h-11" variant={selectedName === s.name ? "secondary" : "default"} onClick={() => onSelect(s)} aria-pressed={selectedName === s.name}>
                    {selectedName === s.name ? "Selected" : "Select station"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{q.data.sourceNote}</p>
        </>
      )}
    </div>
  );
}
