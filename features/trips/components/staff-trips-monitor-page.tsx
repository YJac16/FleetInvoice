"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import dayjs from "dayjs";
import { Radio } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { AssignStaffTripDialog } from "@/features/trips/components/assign-staff-trip-dialog";
import { EditWaybillDialog } from "@/features/trips/components/edit-waybill-dialog";
import { TripActorLine } from "@/features/trips/components/trip-actor-line";
import { useOrgActorNames } from "@/hooks/use-org-actor-names";
import { canSeeActorNames } from "@/lib/permissions/actor-names";
import { AdminQueryGate } from "@/components/admin/admin-loading";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { EmptyState } from "@/components/shared/empty-state";
import { KanbanSkeleton } from "@/components/shared/card-grid-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { useDateRangeFilter } from "@/hooks/use-date-range-filter";
import {
  isRangeQueryRefreshing,
  useShowListSkeleton,
} from "@/hooks/use-list-query-skeleton";
import { RangeQueryBody } from "@/components/shared/range-query-body";
import { primaryRouteQueryMeta } from "@/lib/react-query/primary-route-meta";
import { formatRangeLabel } from "@/lib/date-range/sast-range";
import { Button } from "@/components/ui/button";
import {
  pathCoordinatesFromGpsPoints,
  staffTripLiveMarkers,
} from "@/features/driver-portal/lib/gps";
import { staffTripStatusLabel } from "@/features/driver-portal/lib/staff-transitions";
import { StaffTripGpsMap } from "@/features/trips/components/staff-trip-gps-map";
import { StaffTripStatusTimeline } from "@/features/trips/components/staff-trip-status-timeline";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { tripCompanyLabel } from "@/features/trips/lib/trip-display";
import { STAFF_TRIP_STATUSES, type StaffTripStatus } from "@/lib/constants";
import {
  listGpsLastPositions,
  listGpsPointsForTrip,
} from "@/services/gps.service";
import {
  cancelStaffTrip,
  isDriverOnline,
  listDriverPresence,
  listStaffTripsForAdmin,
} from "@/services/staff-trips.service";
import type { DriverPresence, StaffTrip } from "@/types";
import { getErrorMessage } from "@/utils/errors";
import { queryKeys } from "@/utils/query";
import { cn } from "@/lib/utils";

const MONITOR_COLUMNS: StaffTripStatus[] = [
  "assigned",
  "en_route_pickup",
  "en_route_company",
  "completed",
];

const COLUMN_ACCENT: Record<StaffTripStatus, string> = {
  assigned: "border-l-zinc-400",
  en_route_pickup: "border-l-amber-500",
  en_route_company: "border-l-blue-500",
  completed: "border-l-emerald-500",
  cancelled: "border-l-red-500",
};

function groupByStatus(trips: StaffTrip[]) {
  const map = new Map<string, StaffTrip[]>();
  for (const status of STAFF_TRIP_STATUSES) map.set(status, []);
  for (const trip of trips) {
    const list = map.get(trip.status) ?? [];
    list.push(trip);
    map.set(trip.status, list);
  }
  return map;
}

function canCancelStaffTrip(status: StaffTrip["status"]): boolean {
  return (
    status === "assigned" ||
    status === "en_route_pickup" ||
    status === "en_route_company"
  );
}

function canVoidCompletedWaybill(status: StaffTrip["status"]): boolean {
  return status === "completed";
}

export function StaffTripsMonitorPage() {
  const { can, activeRole, isPlatformOwner } = useOrg();
  const organisationId = useActiveOrgId();
  const actorNames = useOrgActorNames(organisationId, canSeeActorNames(activeRole, isPlatformOwner));
  const canManage = can("trips:manage");
  const canAdminEdit = can("trips:admin_edit");
  const canViewGps = can("gps:view") || can("dispatch:view") || canManage;
  const queryClient = useQueryClient();

  const { range, setPreset, setCustomRange } = useDateRangeFilter("this_week");
  const from = range.from;
  const toExclusive = range.toExclusive;

  const [playbackTripId, setPlaybackTripId] = useState<string | null>(null);
  const [createWaybillOpen, setCreateWaybillOpen] = useState(false);
  const [editingTrip, setEditingTrip] = useState<StaffTrip | null>(null);
  const [voidOrCancelTrip, setVoidOrCancelTrip] = useState<StaffTrip | null>(
    null
  );

  const tripsQuery = useQuery({
    queryKey: organisationId
      ? queryKeys.staffTripsAdmin(organisationId, from, toExclusive)
      : ["staff-trips-admin", "none"],
    queryFn: () => listStaffTripsForAdmin(organisationId!, from, toExclusive),
    enabled: Boolean(organisationId),
    refetchInterval: 15_000,
    placeholderData: keepPreviousData,
    meta: primaryRouteQueryMeta,
  });

  const showTripsSkeleton = useShowListSkeleton(tripsQuery);
  const rangeRefreshing = isRangeQueryRefreshing(tripsQuery);

  const presenceQuery = useQuery({
    queryKey: organisationId
      ? queryKeys.driverPresence(organisationId)
      : ["driver-presence", "none"],
    queryFn: () => listDriverPresence(organisationId!),
    enabled: Boolean(organisationId),
    refetchInterval: 30_000,
  });

  const positionsQuery = useQuery({
    queryKey: organisationId
      ? queryKeys.gpsLastPositions(organisationId)
      : ["gps-last-positions", "none"],
    queryFn: () => listGpsLastPositions(organisationId!),
    enabled: Boolean(organisationId) && canViewGps,
    refetchInterval: 10_000,
  });

  const playbackQuery = useQuery({
    queryKey:
      organisationId && playbackTripId
        ? queryKeys.gpsPointsForTrip(organisationId, playbackTripId)
        : ["gps-points-trip", "none"],
    queryFn: () => listGpsPointsForTrip(organisationId!, playbackTripId!),
    enabled: Boolean(organisationId) && Boolean(playbackTripId) && canViewGps,
  });

  const presenceByDriver = useMemo(() => {
    const map = new Map<string, DriverPresence>();
    for (const p of presenceQuery.data ?? []) {
      map.set(p.driver_id, p);
    }
    return map;
  }, [presenceQuery.data]);

  const trips = tripsQuery.data ?? [];
  const grouped = groupByStatus(trips);

  const liveMarkers = useMemo(
    () => staffTripLiveMarkers(trips, positionsQuery.data ?? []),
    [trips, positionsQuery.data]
  );

  const summary = useMemo(() => {
    const enRoute =
      (grouped.get("en_route_pickup")?.length ?? 0) +
      (grouped.get("en_route_company")?.length ?? 0);
    return {
      total: trips.length,
      assigned: grouped.get("assigned")?.length ?? 0,
      enRoute,
      completed: grouped.get("completed")?.length ?? 0,
      liveDrivers: liveMarkers.length,
    };
  }, [trips.length, grouped, liveMarkers.length]);

  const playbackPath = useMemo(() => {
    if (!playbackTripId || !playbackQuery.data?.length) return [];
    return [
      {
        id: playbackTripId,
        coordinates: pathCoordinatesFromGpsPoints(playbackQuery.data),
        color: "#2563eb",
      },
    ];
  }, [playbackTripId, playbackQuery.data]);

  const mapMarkers = playbackTripId ? [] : liveMarkers;
  const mapPaths = playbackTripId ? playbackPath : [];

  const invalidateStaffTrips = async () => {
    if (!organisationId) return;
    await queryClient.invalidateQueries({
      queryKey: queryKeys.staffTripsAdmin(organisationId, from, toExclusive),
    });
    await queryClient.invalidateQueries({
      queryKey: queryKeys.invoices(organisationId),
    });
  };

  const cancelMutation = useMutation({
    mutationFn: cancelStaffTrip,
    onSuccess: async () => {
      const voiding = voidOrCancelTrip?.status === "completed";
      toast.success(voiding ? "Waybill voided" : "Trip cancelled");
      setVoidOrCancelTrip(null);
      await invalidateStaffTrips();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const voidOrCancelIsCompleted = voidOrCancelTrip?.status === "completed";

  if (!organisationId) {
    return (
      <EmptyState
        title="Select an organisation"
        description="Choose an organisation to monitor staff trips."
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Staff transport monitor"
        description="Control room · live waybills, GPS, and draft invoice sync on complete."
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setCreateWaybillOpen(true)}>
              Create waybill
            </Button>
          ) : null
        }
      />

      <DateRangeFilter
        range={range}
        onPresetChange={setPreset}
        onCustomChange={setCustomRange}
        updating={rangeRefreshing}
      />

      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Radio className="size-3 text-emerald-500" aria-hidden />
          {summary.total} trip{summary.total === 1 ? "" : "s"} ·{" "}
          {formatRangeLabel(range)}
        </span>
        <span className="text-muted-foreground">·</span>
        <span className="text-muted-foreground">
          {summary.assigned} assigned
        </span>
        <span className="text-muted-foreground">·</span>
        <span className="font-medium text-amber-600 dark:text-amber-400">
          {summary.enRoute} en route
        </span>
        <span className="text-muted-foreground">·</span>
        <span className="text-emerald-600 dark:text-emerald-400">
          {summary.completed} done
        </span>
        {canViewGps && !playbackTripId ? (
          <>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">
              {summary.liveDrivers} GPS live
            </span>
          </>
        ) : null}
      </div>

      {canViewGps ? (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-sans font-semibold text-base font-semibold">Live map</h2>
              {!playbackTripId && summary.liveDrivers > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
                  Live
                </span>
              ) : null}
            </div>
            {playbackTripId ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPlaybackTripId(null)}
              >
                Back to live
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                {liveMarkers.length} driver
                {liveMarkers.length === 1 ? "" : "s"} reporting GPS
              </p>
            )}
          </div>
          <AdminQueryGate
            label="Loading trip path"
            isLoading={Boolean(playbackTripId) && playbackQuery.isLoading}
            isFetching={Boolean(playbackTripId) && playbackQuery.isFetching}
            isError={Boolean(playbackTripId) && playbackQuery.isError}
            data={playbackTripId ? playbackQuery.data : []}
            error={playbackQuery.error}
            onRetry={() => {
              void playbackQuery.refetch();
            }}
            rows={2}
            size="md"
          >
            <StaffTripGpsMap
              markers={mapMarkers}
              paths={mapPaths}
              fitToPathId={playbackTripId}
              className="h-[340px] w-full overflow-hidden rounded-lg border"
              emptyMessage={
                playbackTripId
                  ? "No GPS trail recorded for this trip."
                  : "No en-route drivers reporting GPS. Positions appear when trips are en route."
              }
            />
          </AdminQueryGate>
          {playbackTripId ? (
            <p className="text-xs text-muted-foreground">
              Path playback for completed trip
              {playbackQuery.data?.length
                ? ` · ${playbackQuery.data.length} points`
                : ""}
            </p>
          ) : null}
        </section>
      ) : null}

      <AdminQueryGate
        label="Loading staff transport"
        isLoading={showTripsSkeleton}
        isFetching={tripsQuery.isFetching}
        isError={tripsQuery.isError}
        data={tripsQuery.data}
        error={tripsQuery.error}
        onRetry={() => {
          void tripsQuery.refetch();
        }}
        skeleton={<KanbanSkeleton columns={MONITOR_COLUMNS.length} />}
      >
        <RangeQueryBody query={tripsQuery} refreshing={rangeRefreshing}>
        {trips.length === 0 ? (
          <EmptyState
            title="No trips in this range"
            description="Adjust the date range or create a waybill for this period."
          />
        ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {MONITOR_COLUMNS.map((status) => {
            const columnTrips = grouped.get(status) ?? [];
            return (
              <section
                key={status}
                className={cn(
                  "rounded-lg border border-l-4 bg-card p-3",
                  COLUMN_ACCENT[status]
                )}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {staffTripStatusLabel(status)}
                  </h2>
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
                      columnTrips.length > 0
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground"
                    )}
                  >
                    {columnTrips.length}
                  </span>
                </div>
                {columnTrips.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    No trips in this stage
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {columnTrips.map((trip) => {
                      const driverId =
                        trip.trip_assignments?.find((a) => !a.released_at)
                          ?.driver_id ?? null;
                      const driverName =
                        trip.trip_assignments?.find((a) => !a.released_at)
                          ?.drivers?.full_name ?? "—";
                      const presence = driverId
                        ? presenceByDriver.get(driverId)
                        : undefined;
                      const online = isDriverOnline(presence);
                      const isPlayback = playbackTripId === trip.id;
                      const companyLabel = tripCompanyLabel(trip) ?? "—";

                      return (
                        <li
                          key={trip.id}
                          className={cn(
                            "rounded-md border bg-background/60 px-2.5 py-2 text-sm",
                            isPlayback && "border-primary ring-1 ring-primary/30"
                          )}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline justify-between gap-1">
                                <p className="truncate font-medium leading-tight">
                                  {companyLabel}
                                </p>
                                <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                                  {dayjs(trip.planned_start).format("HH:mm")}
                                </span>
                              </div>
                              <p className="truncate text-xs text-muted-foreground">
                                {trip.area_text}
                              </p>
                              <p className="mt-0.5 text-[10px] text-muted-foreground">
                                {trip.pax_count ?? 0} pax
                                {trip.total_km != null
                                  ? ` · ${trip.total_km} km`
                                  : trip.opening_km != null
                                    ? ` · ${trip.opening_km} km`
                                    : ""}
                              </p>
                              <TripActorLine
                                trip={trip}
                                names={actorNames}
                                className="mt-0.5 truncate text-[10px] text-muted-foreground"
                              />
                            </div>
                          </div>
                          <StaffTripStatusTimeline
                            status={trip.status}
                            size="compact"
                            className="mt-2"
                          />
                          <div className="mt-1.5 flex items-center justify-between gap-1">
                            <div className="flex min-w-0 items-center gap-1.5 text-[10px]">
                              <span
                                className={cn(
                                  "size-1.5 shrink-0 rounded-full",
                                  online ? "bg-emerald-500" : "bg-zinc-400"
                                )}
                                title={online ? "Online" : "Offline"}
                              />
                              <span className="truncate text-muted-foreground">
                                {driverName}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5">
                              {canViewGps && status === "completed" ? (
                                <Button
                                  size="xs"
                                  variant={isPlayback ? "default" : "ghost"}
                                  className="h-6 px-1.5 text-[10px]"
                                  onClick={() =>
                                    setPlaybackTripId(isPlayback ? null : trip.id)
                                  }
                                >
                                  {isPlayback ? "Hide" : "Path"}
                                </Button>
                              ) : null}
                              {canAdminEdit && trip.status === "completed" ? (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  className="h-6 px-1.5 text-[10px]"
                                  onClick={() => setEditingTrip(trip)}
                                >
                                  Edit
                                </Button>
                              ) : null}
                              {canManage &&
                              (canCancelStaffTrip(trip.status) ||
                                canVoidCompletedWaybill(trip.status)) ? (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  className="h-6 px-1.5 text-[10px] text-destructive"
                                  disabled={cancelMutation.isPending}
                                  onClick={() => setVoidOrCancelTrip(trip)}
                                >
                                  {trip.status === "completed"
                                    ? "Void waybill"
                                    : "Cancel"}
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
        )}
        </RangeQueryBody>
      </AdminQueryGate>

      {!canManage ? (
        <p className="text-xs text-muted-foreground">
          Read-only view. Dispatchers can create waybills from the Trips page.
        </p>
      ) : null}

      <AssignStaffTripDialog
        open={createWaybillOpen}
        onOpenChange={setCreateWaybillOpen}
        organisationId={organisationId}
        onAssigned={() => void invalidateStaffTrips()}
      />

      <EditWaybillDialog
        open={Boolean(editingTrip)}
        onOpenChange={(open) => {
          if (!open) setEditingTrip(null);
        }}
        organisationId={organisationId}
        trip={editingTrip}
        onSaved={() => void invalidateStaffTrips()}
      />

      <ConfirmDialog
        open={Boolean(voidOrCancelTrip)}
        onOpenChange={(open) => {
          if (!open) setVoidOrCancelTrip(null);
        }}
        title={
          voidOrCancelIsCompleted ? "Void waybill?" : "Cancel staff trip?"
        }
        description={
          voidOrCancelIsCompleted
            ? "This voids the completed waybill and marks the trip as cancelled. If the linked weekly invoice is still a draft, its line for this waybill will be removed."
            : "This cancels the trip before completion. The driver will no longer see it as active."
        }
        confirmLabel={
          voidOrCancelIsCompleted ? "Void waybill" : "Cancel trip"
        }
        loading={cancelMutation.isPending}
        onConfirm={() => {
          if (voidOrCancelTrip) cancelMutation.mutate(voidOrCancelTrip.id);
        }}
      />
    </div>
  );
}
