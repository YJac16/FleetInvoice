"use client";

import { useQuery } from "@tanstack/react-query";
import { Plus, Search, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useOrg } from "@/components/layout/org-context";
import { EmptyState } from "@/components/shared/empty-state";
import { MobileFilters } from "@/components/shared/mobile-filters";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DrivePill, PolicePill, StatusPill } from "@/features/incidents/components/incident-badges";
import { STATUS_LABELS } from "@/features/incidents/lib/form";
import {
  computeKpis,
  DEFAULT_FILTERS,
  driveState,
  filterIncidents,
  officeCapabilities,
  policeState,
  statusFilterOptions,
  type ListFilters,
  type PoliceFilter,
  type StatusFilter,
} from "@/features/incidents/lib/office";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { incidentAccess } from "@/lib/incidents/access";
import { formatSastDateTime, sastDate } from "@/lib/incidents/deadline";
import type { Incident } from "@/lib/incidents/types";
import { cn } from "@/lib/utils";
import { listDrivers } from "@/services/drivers.service";
import { listIncidents } from "@/services/incidents.service";
import { listVehicles } from "@/services/vehicles.service";

const SELECT = "min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** How many of the secondary filters (not search) differ from their defaults. */
export function activeFilterCount(f: ListFilters): number {
  return (f.status !== DEFAULT_FILTERS.status ? 1 : 0) + (f.vehicleId !== DEFAULT_FILTERS.vehicleId ? 1 : 0) + (f.police !== DEFAULT_FILTERS.police ? 1 : 0);
}

export function IncidentsListPage() {
  const organisationId = useActiveOrgId();
  const { activeRole, isPlatformOwner, canModule } = useOrg();
  const access = incidentAccess(activeRole, isPlatformOwner, canModule);
  const caps = officeCapabilities(activeRole, isPlatformOwner, access);
  const followupAvailable = isPlatformOwner || canModule("maintenance");
  const [filters, setFilters] = useState<ListFilters>(DEFAULT_FILTERS);
  const set = <K extends keyof ListFilters>(k: K, v: ListFilters[K]) => setFilters((f) => ({ ...f, [k]: v }));

  const incidentsQ = useQuery({
    queryKey: ["incidents-office", organisationId],
    queryFn: () => listIncidents(organisationId!),
    enabled: Boolean(organisationId) && access.view,
  });
  const vehiclesQ = useQuery({ queryKey: ["incident-vehicles", organisationId], queryFn: () => listVehicles(organisationId!), enabled: Boolean(organisationId) });
  const driversQ = useQuery({ queryKey: ["incident-drivers", organisationId], queryFn: () => listDrivers(organisationId!), enabled: Boolean(organisationId) });

  const vehicleReg = useMemo(() => new Map((vehiclesQ.data ?? []).map((v) => [v.id, v.registration_number || v.name])), [vehiclesQ.data]);
  const driverName = useMemo(() => new Map((driversQ.data ?? []).map((d) => [d.id, d.full_name])), [driversQ.data]);
  const lookup = {
    driverName: (id: string | null) => (id ? (driverName.get(id) ?? "") : ""),
    vehicleReg: (id: string) => vehicleReg.get(id) ?? "",
  };

  const all = incidentsQ.data ?? [];
  const now = new Date();
  const today = sastDate(now);
  const kpis = computeKpis(all, today, now);
  const rows = filterIncidents(all, filters, lookup, now);
  const showClaims = access.followup && (isPlatformOwner || activeRole === "organisation_admin" || activeRole === "manager");
  const canLog = access.create && (isPlatformOwner || activeRole === "organisation_admin" || activeRole === "manager" || activeRole === "dispatcher");

  return (
    <div className="flex min-w-0 flex-col">
      <PageHeader
        title="Accidents and incidents"
        description="Reports from drivers and the office, with police reporting deadlines."
        actions={
          canLog ? (
            <Link href="/incidents/new" className={cn(buttonVariants(), "min-h-11")}>
              <Plus className="mr-2 size-4" aria-hidden />
              Log incident
            </Link>
          ) : null
        }
      />

      <section aria-label="Summary" className={cn("mb-6 grid grid-cols-2 gap-3 max-md:order-last max-md:mt-6 max-md:mb-0", showClaims ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
        <StatCard compact title="Open incidents" value={kpis.open} />
        <StatCard
          compact
          title="Police report due"
          value={kpis.policeDue + kpis.policeOverdue}
          description={`${kpis.policeOverdue} overdue, ${kpis.policeDue} due within 24 h`}
          className={cn(kpis.policeOverdue > 0 && "border-destructive/60", kpis.policeOverdue === 0 && kpis.policeDue > 0 && "border-amber-500/60")}
        />
        <StatCard compact title="Vehicles off road" value={kpis.offRoad} />
        {showClaims ? <StatCard compact title="Open claims" value={kpis.openClaims} /> : null}
      </section>

      <section aria-label="Filters" className="mb-4 flex items-end gap-2 md:block">
        <label className="min-w-0 flex-1 space-y-1.5 text-sm font-medium md:hidden">
          <span className="sr-only">Search</span>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              value={filters.search}
              onChange={(e) => set("search", e.target.value)}
              placeholder="Search incidents"
              aria-label="Search incidents"
              className="min-h-11 pl-9"
            />
          </div>
        </label>
        <MobileFilters
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          activeCount={activeFilterCount(filters)}
          onReset={() => setFilters((f) => ({ ...DEFAULT_FILTERS, search: f.search }))}
        >
          <div className="contents">
            <label className="block space-y-1.5 text-sm font-medium">
              Status
              <select className={SELECT} value={filters.status} onChange={(e) => set("status", e.target.value as StatusFilter)}>
                {statusFilterOptions(followupAvailable).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              Vehicle
              <select className={SELECT} value={filters.vehicleId} onChange={(e) => set("vehicleId", e.target.value)}>
                <option value="">All vehicles</option>
                {(vehiclesQ.data ?? []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number || v.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              Police deadline
              <select className={SELECT} value={filters.police} onChange={(e) => set("police", e.target.value as PoliceFilter)}>
                <option value="all">All</option>
                <option value="unreported">Unreported</option>
                <option value="overdue">Overdue</option>
                <option value="due24">Due within 24h</option>
              </select>
            </label>
            <label className="hidden space-y-1.5 text-sm font-medium md:block">
              Search
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  type="search"
                  value={filters.search}
                  onChange={(e) => set("search", e.target.value)}
                  placeholder="Reference, driver, reg, station, AR/CAS"
                  className="min-h-11 pl-9"
                />
              </div>
            </label>
          </div>
        </MobileFilters>
      </section>

      {incidentsQ.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading incidents…</p>
      ) : incidentsQ.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load incidents.
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={ShieldAlert}
          title={all.length ? "No incidents match these filters" : "No incidents reported yet"}
          description={all.length ? "Try clearing a filter or the search." : "Reports from drivers and the office will appear here."}
          action={
            !all.length && canLog ? (
              <Link href="/incidents/new" className={cn(buttonVariants(), "min-h-11 md:min-h-8")}>
                <Plus className="mr-2 size-4" aria-hidden />
                Log incident
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border lg:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Reference and date</th>
                  <th scope="col" className="px-4 py-3 font-medium">Vehicle and driver</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Police</th>
                  <th scope="col" className="px-4 py-3 font-medium">Vehicle state</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((i) => (
                  <Row key={i.id} i={i} lookup={lookup} today={today} now={now} />
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-3 lg:hidden">
            {rows.map((i) => (
              <Card key={i.id} i={i} lookup={lookup} today={today} now={now} />
            ))}
          </ul>
        </>
      )}
      {caps.readOnly ? <p className="mt-4 text-xs text-muted-foreground">You have view-only access to incidents.</p> : null}
    </div>
  );
}

type RowProps = { i: Incident; lookup: { driverName: (id: string | null) => string; vehicleReg: (id: string) => string }; today: string; now: Date };

function Row({ i, lookup, today, now }: RowProps) {
  const p = policeState(i, now);
  return (
    <tr className="align-top">
      <td className="px-4 py-3">
        <p className="font-medium">{i.reference_code}</p>
        <p className="text-xs text-muted-foreground tabular-nums">{formatSastDateTime(i.occurred_at)} SAST</p>
      </td>
      <td className="px-4 py-3">
        <p>{lookup.vehicleReg(i.vehicle_id) || "Vehicle"}</p>
        <p className="text-xs text-muted-foreground">{lookup.driverName(i.driver_id) || "No driver"}</p>
      </td>
      <td className="px-4 py-3"><StatusPill label={STATUS_LABELS[i.status]} /></td>
      <td className="space-y-1 px-4 py-3">
        <PolicePill state={p} />
        {p.nudge ? <p className="text-xs text-muted-foreground">{p.nudge}</p> : null}
      </td>
      <td className="px-4 py-3"><DrivePill state={driveState(i, today)} /></td>
      <td className="px-4 py-3 text-right">
        <Link href={`/incidents/${i.id}`} className="inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline" aria-label={`Open ${i.reference_code}`}>
          Open
        </Link>
      </td>
    </tr>
  );
}

function Card({ i, lookup, today, now }: RowProps) {
  const p = policeState(i, now);
  return (
    <li>
      <Link href={`/incidents/${i.id}`} className="block min-h-14 space-y-2 rounded-xl border bg-card p-4 text-card-foreground motion-safe:transition-colors motion-safe:duration-150 hover:bg-muted/50 active:scale-[0.98]">
        <div className="flex items-start justify-between gap-2">
          <p className="font-semibold">{i.reference_code}</p>
          <StatusPill label={STATUS_LABELS[i.status]} />
        </div>
        <p className="text-sm text-muted-foreground tabular-nums">
          {formatSastDateTime(i.occurred_at)} SAST · {lookup.vehicleReg(i.vehicle_id) || "Vehicle"} · {lookup.driverName(i.driver_id) || "No driver"}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <PolicePill state={p} />
          <DrivePill state={driveState(i, today)} />
        </div>
      </Link>
    </li>
  );
}
