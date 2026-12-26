"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Bus, MapPin, Plus, UserPlus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AdminQueryGate } from "@/components/admin/admin-loading";
import { useOrg } from "@/components/layout/org-context";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { MobileFilters } from "@/components/shared/mobile-filters";
import { RowActionsMenu, type RowAction } from "@/components/shared/row-actions-menu";
import { PageHeader } from "@/components/shared/page-header";
import { SearchBar } from "@/components/shared/search-bar";
import { useDateRangeFilter } from "@/hooks/use-date-range-filter";
import { usePreservedRangeHref } from "@/hooks/use-preserved-range-href";
import {
  isRangeQueryRefreshing,
  useShowListSkeleton,
} from "@/hooks/use-list-query-skeleton";
import { RangeQueryBody } from "@/components/shared/range-query-body";
import { useTripsListQuery } from "@/hooks/use-trips-list-query";
import { CsvExportButton } from "@/features/settings/components/csv-export-button";
import { tripsCsv } from "@/features/settings/lib/insights-branding";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { AssignStaffTripDialog } from "@/features/trips/components/assign-staff-trip-dialog";
import { PendingDriverTripsPanel } from "@/features/trips/components/pending-driver-trips-panel";
import { countPendingDriverSubmissions } from "@/services/driver-submitted-trips.service";
import { AssignTripDialog } from "@/features/trips/components/assign-trip-dialog";
import { GenerateTripsDialog } from "@/features/trips/components/generate-trips-dialog";
import { TripLocationsDialog } from "@/features/trips/components/trip-locations-dialog";
import { TripPassengersDialog } from "@/features/trips/components/trip-passengers-dialog";
import { tripActorLabels } from "@/features/trips/lib/actor-labels";
import { useOrgActorNames } from "@/hooks/use-org-actor-names";
import { canSeeActorNames } from "@/lib/permissions/actor-names";
import {
  tripAreaLabel,
  tripRouteLabel,
} from "@/features/trips/lib/trip-display";
import { canTransition } from "@/features/trips/lib/transitions";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { useDebounce } from "@/hooks/use-debounce";
import { resolveTripsListEmptyState } from "@/features/trips/lib/trips-empty-state";
import { cancelTrip, orgHasAnyTrips } from "@/services/trips.service";
import type { Trip } from "@/types";
import { getErrorMessage } from "@/utils/errors";
import { formatDateTime } from "@/utils/format";
import { queryKeys } from "@/utils/query";
import Link from "next/link";
import { useRouter } from "next/navigation";

export function TripsPage() {
  const { can, activeRole, isPlatformOwner } = useOrg();
  const organisationId = useActiveOrgId();
  const actorNames = useOrgActorNames(organisationId, canSeeActorNames(activeRole, isPlatformOwner));
  const canManage = can("trips:manage");
  const canAdministerDriverTrips = can("trips:admin_edit");
  const canViewAttendance = can("attendance:view") || can("trips:view");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [assignStaffOpen, setAssignStaffOpen] = useState(false);
  const [cancelling, setCancelling] = useState<Trip | null>(null);
  const [assigningTripId, setAssigningTripId] = useState<string | null>(null);
  const [passengersTrip, setPassengersTrip] = useState<Trip | null>(null);
  const [locationsTrip, setLocationsTrip] = useState<Trip | null>(null);
  const [tripsTab, setTripsTab] = useState<"scheduled" | "driver_pending">(
    "scheduled"
  );
  const { range, setPreset, setCustomRange } = useDateRangeFilter("this_week");
  const rangeHref = usePreservedRangeHref();
  const router = useRouter();

  const tripsQuery = useTripsListQuery(organisationId, range);

  const pendingDriverCountQuery = useQuery({
    queryKey: organisationId
      ? [...queryKeys.pendingDriverSubmissions(organisationId), "count"]
      : ["pending-driver-count", "none"],
    queryFn: () => countPendingDriverSubmissions(organisationId!),
    enabled: Boolean(organisationId) && canManage,
    refetchInterval: 60_000,
  });
  const pendingDriverCount = pendingDriverCountQuery.data ?? 0;

  const showTripsSkeleton = useShowListSkeleton(tripsQuery);
  const rangeRefreshing = isRangeQueryRefreshing(tripsQuery);

  const hasSearchFilter = debouncedSearch.trim().length > 0;
  const rangedResultEmpty =
    !showTripsSkeleton && (tripsQuery.data ?? []).length === 0;

  const orgTripsExistQuery = useQuery({
    queryKey: organisationId
      ? queryKeys.tripsOrgHasAny(organisationId)
      : ["trips-org-has-any", "none"],
    queryFn: () => orgHasAnyTrips(organisationId!),
    enabled: Boolean(organisationId) && rangedResultEmpty && !hasSearchFilter,
    staleTime: 60_000,
  });

  const emptyState = resolveTripsListEmptyState({
    hasSearchFilter,
    orgHasAnyTrips: orgTripsExistQuery.data,
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => cancelTrip(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.trips(organisationId!),
      });
      toast.success("Trip cancelled");
      setCancelling(null);
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const rows = useMemo(() => {
    const data = tripsQuery.data ?? [];
    const query = debouncedSearch.trim().toLowerCase();
    if (!query) return data;
    return data.filter((trip) =>
      [
        trip.routes?.name,
        trip.notes,
        trip.area_text,
        trip.service_locations,
        trip.companies?.name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [tripsQuery.data, debouncedSearch]);

  const columns = useMemo<ColumnDef<Trip, unknown>[]>(
    () => [
      {
        accessorKey: "routes",
        header: "Route",
        cell: ({ row }) => tripRouteLabel(row.original),
      },
      {
        accessorKey: "planned_start",
        header: "Planned start",
        cell: ({ row }) => formatDateTime(row.original.planned_start),
      },
      {
        accessorKey: "planned_end",
        header: "Planned end",
        cell: ({ row }) => formatDateTime(row.original.planned_end),
      },
      {
        id: "locations",
        header: "Area",
        cell: ({ row }) => tripAreaLabel(row.original),
      },
      {
        id: "driver",
        header: "Driver",
        cell: ({ row }) => {
          const active = row.original.trip_assignments?.find(
            (assignment) => !assignment.released_at
          );
          return active?.drivers?.full_name ?? "—";
        },
      },
      {
        id: "entered_by",
        header: "Entered by",
        cell: ({ row }) => {
          const { enteredBy, lastEditedBy } = tripActorLabels(row.original, actorNames);
          return (
            <div className="text-sm">
              <div>{enteredBy ?? "—"}</div>
              {lastEditedBy ? (
                <div className="text-xs text-muted-foreground">Last edited by {lastEditedBy}</div>
              ) : null}
            </div>
          );
        },
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) => {
          const status = row.original.status;
          const canAssign = canManage && (status === "planned" || status === "assigned");
          const canEditLocations = canManage && status !== "cancelled";
          const canCancel = canManage && canTransition(status, "cancelled");
          const trip = row.original;
          const candidates: (RowAction & { primary?: boolean })[] = [];
          if (canAssign) candidates.push({ key: "assign", label: "Assign", icon: <UserPlus aria-hidden />, onSelect: () => setAssigningTripId(trip.id) });
          if (canViewAttendance) candidates.push({ key: "passengers", label: "Passengers", icon: <Users aria-hidden />, onSelect: () => setPassengersTrip(trip) });
          if (canEditLocations) candidates.push({ key: "locations", label: "Locations", icon: <MapPin aria-hidden />, onSelect: () => setLocationsTrip(trip) });
          // One clear primary action (first available); the rest go in the overflow menu.
          const [first, ...rest] = candidates;
          const actions: RowAction[] = rest.map(({ primary: _p, ...a }) => a);
          if (canCancel) actions.push({ key: "cancel", label: "Cancel trip", destructive: true, onSelect: () => setCancelling(trip) });
          return (
            <RowActionsMenu
              label={`More actions for ${tripRouteLabel(trip)}`}
              primary={first ? { label: first.label, onClick: first.onSelect } : null}
              actions={actions}
            />
          );
        },
      },
    ],
    [canManage, canViewAttendance, actorNames]
  );

  if (!organisationId) {
    return (
      <div>
        <PageHeader
          title="Trips"
          description="Planned trips generated from route schedules."
        />
        <EmptyState
          title="Select an organisation"
          description="Choose an organisation from the switcher to view trips."
        />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Trips"
        description="Planned trips generated from route schedules."
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                className="hidden md:inline-flex"
                render={<Link href={rangeHref("/staff-transport")} />}
              >
                Monitor
              </Button>
              <Button variant="secondary" className="hidden md:inline-flex" onClick={() => setAssignStaffOpen(true)}>
                Create waybill
              </Button>
              <Button className="min-h-11 md:min-h-8" onClick={() => setGenerateOpen(true)}>
                <Plus className="size-4" />
                Generate trips
              </Button>
              <div className="md:hidden">
                <RowActionsMenu
                  label="More trip actions"
                  actions={[
                    { key: "monitor", label: "Monitor", onSelect: () => router.push(rangeHref("/staff-transport")) },
                    { key: "waybill", label: "Create waybill", onSelect: () => setAssignStaffOpen(true) },
                  ]}
                />
              </div>
              <CsvExportButton
                organisationId={organisationId}
                filename="trips"
                build={() =>
                  tripsCsv(
                    rows.map((t) => ({
                      route: tripRouteLabel(t),
                      planned_start: t.planned_start,
                      planned_end: t.planned_end,
                      area: tripAreaLabel(t),
                      driver: t.trip_assignments?.find((a) => !a.released_at)?.drivers?.full_name ?? "",
                      status: t.status,
                    }))
                  )
                }
              />
            </div>
          ) : null
        }
      />

      {canManage ? (
        <div className="mb-4 flex flex-wrap gap-2 border-b border-border pb-3">
          <Button
            type="button"
            size="sm"
            className="max-md:min-h-11"
            variant={tripsTab === "scheduled" ? "default" : "outline"}
            onClick={() => setTripsTab("scheduled")}
          >
            Scheduled trips
          </Button>
          <Button
            type="button"
            size="sm"
            className="max-md:min-h-11"
            variant={tripsTab === "driver_pending" ? "default" : "outline"}
            onClick={() => setTripsTab("driver_pending")}
          >
            Pending driver trips
            {pendingDriverCount > 0 ? (
              <span className="ml-2 rounded-full bg-primary-foreground/20 px-2 py-0.5 text-xs">
                {pendingDriverCount}
              </span>
            ) : null}
          </Button>
        </div>
      ) : null}

      {tripsTab === "driver_pending" && canManage ? (
        <PendingDriverTripsPanel
          organisationId={organisationId}
          canManage={canManage}
          canAdminister={canAdministerDriverTrips}
        />
      ) : null}

      {tripsTab === "scheduled" ? (
        <>
          <div className="mb-4 flex flex-col gap-4 md:flex-col">
            <div className="flex items-center gap-2 md:contents">
              <div className="min-w-0 flex-1 md:order-2 md:flex-none [&_input]:max-md:min-h-11 [&_input]:max-md:max-w-none">
                <SearchBar value={search} onChange={setSearch} />
              </div>
              <MobileFilters
                className="md:order-1"
                activeCount={range.preset === "this_week" ? 0 : 1}
                onReset={() => setPreset("this_week")}
              >
                <DateRangeFilter
                  range={range}
                  onPresetChange={setPreset}
                  onCustomChange={setCustomRange}
                  updating={rangeRefreshing}
                />
              </MobileFilters>
            </div>
          </div>

          <AdminQueryGate
            label="Loading trips"
            isLoading={showTripsSkeleton}
            isFetching={tripsQuery.isFetching}
            isError={tripsQuery.isError}
            data={tripsQuery.data}
            error={tripsQuery.error}
            onRetry={() => {
              void tripsQuery.refetch();
            }}
          >
            <RangeQueryBody query={tripsQuery} refreshing={rangeRefreshing}>
              {rows.length === 0 ? (
                <EmptyState
                  icon={Bus}
                  title={emptyState.title}
                  description={emptyState.description}
                  actionLabel={
                    canManage && emptyState.showGenerateAction
                      ? "Generate trips"
                      : undefined
                  }
                  onAction={
                    canManage && emptyState.showGenerateAction
                      ? () => setGenerateOpen(true)
                      : undefined
                  }
                />
              ) : (
                <DataTable columns={columns} data={rows} wrapCells />
              )}
            </RangeQueryBody>
          </AdminQueryGate>
        </>
      ) : null}

      <AssignStaffTripDialog
        open={assignStaffOpen}
        onOpenChange={setAssignStaffOpen}
        organisationId={organisationId}
        onAssigned={() => {
          queryClient.invalidateQueries({
            queryKey: queryKeys.trips(organisationId),
          });
          queryClient.invalidateQueries({
            queryKey: queryKeys.staffTripsAdmin(
              organisationId,
              new Date().toISOString().slice(0, 10),
              new Date(Date.now() + 86400000).toISOString().slice(0, 10)
            ),
          });
        }}
      />

      <GenerateTripsDialog
        open={generateOpen}
        onOpenChange={setGenerateOpen}
        organisationId={organisationId}
        onGenerated={() =>
          queryClient.invalidateQueries({
            queryKey: queryKeys.trips(organisationId),
          })
        }
      />

      <AssignTripDialog
        open={Boolean(assigningTripId)}
        onOpenChange={(open) => !open && setAssigningTripId(null)}
        organisationId={organisationId}
        tripId={assigningTripId}
        onAssigned={() =>
          queryClient.invalidateQueries({
            queryKey: queryKeys.trips(organisationId),
          })
        }
      />

      <TripPassengersDialog
        open={Boolean(passengersTrip)}
        onOpenChange={(open) => !open && setPassengersTrip(null)}
        organisationId={organisationId}
        tripId={passengersTrip?.id ?? null}
        tripLabel={passengersTrip?.routes?.name}
      />

      <TripLocationsDialog
        open={Boolean(locationsTrip)}
        onOpenChange={(open) => !open && setLocationsTrip(null)}
        organisationId={organisationId}
        tripId={locationsTrip?.id ?? null}
        tripLabel={locationsTrip?.routes?.name}
        initialValue={
          locationsTrip?.service_locations ?? locationsTrip?.routes?.name ?? ""
        }
        onSaved={() =>
          queryClient.invalidateQueries({
            queryKey: queryKeys.trips(organisationId),
          })
        }
      />

      <ConfirmDialog
        open={Boolean(cancelling)}
        onOpenChange={(open) => !open && setCancelling(null)}
        title="Cancel trip?"
        description="This marks the trip as cancelled. It will remain visible in the trip list."
        confirmLabel="Cancel trip"
        destructive
        loading={cancelMutation.isPending}
        onConfirm={() => cancelling && cancelMutation.mutate(cancelling.id)}
      />
    </div>
  );
}
