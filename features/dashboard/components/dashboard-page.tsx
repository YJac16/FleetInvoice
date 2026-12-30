"use client";

import { FleetFilter } from "@/features/rental/components/fleet-filter";
import type { FleetFilter as FleetFilterValue } from "@/lib/rental/logic";
import { NO_DRIVER_LABEL } from "@/lib/no-assignee-labels";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Bus, Car, CircleUser, Radar } from "lucide-react";

import { publishMaintenanceOverdue } from "@/components/layout/nav-badges";
import { AdminQueryGate } from "@/components/admin/admin-loading";
import { useOrg } from "@/components/layout/org-context";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { CompactSelect } from "@/components/shared/compact-select";
import { EmptyState } from "@/components/shared/empty-state";
import { CardGridSkeleton } from "@/components/shared/card-grid-skeleton";
import { greetingWord } from "@/features/dashboard/lib/greeting";
import { PageHeader } from "@/components/shared/page-header";
import { useDateRangeFilter } from "@/hooks/use-date-range-filter";
import { usePreservedRangeHref } from "@/hooks/use-preserved-range-href";
import {
  isRangeQueryRefreshing,
  useShowListSkeleton,
} from "@/hooks/use-list-query-skeleton";
import { RangeQueryBody } from "@/components/shared/range-query-body";
import { primaryRouteQueryMeta } from "@/lib/react-query/primary-route-meta";
import { formatRangeLabel } from "@/lib/date-range/sast-range";
import { StatCard } from "@/components/shared/stat-card";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import {
  MAIN_NAV,
  NAV_GROUPS,
  type NavGroupId,
} from "@/lib/navigation";
import { isHiddenRoute } from "@/lib/hidden-routes";
import {
  getDashboardCounts,
  getDashboardOpsSummary,
  getDashboardSummary,
} from "@/services/dashboard.service";
import {
  DriverTripsChart,
  InvoiceTotalsChart,
  MaintenanceCostsChart,
  TripsByStatusChart,
} from "@/features/dashboard/components/dashboard-visuals";
import { MaintenanceDueCard } from "@/features/dashboard/components/maintenance-due-card";
import type { MaintenanceDueCardData } from "@/features/dashboard/lib/maintenance-card";
import { DashboardSummaryCards } from "@/features/dashboard/components/dashboard-summary";
import { useDashboardLayout } from "@/features/dashboard/hooks/use-dashboard-layout";
import { isCardAvailable } from "@/features/dashboard/lib/card-availability";
import { cardsToRender, type CardId } from "@/features/dashboard/lib/card-catalogue";
import {
  ComplianceExpiriesCard,
  FuelCostCard,
  FuelLitresCard,
} from "@/features/dashboard/components/extra-cards";
import { queryKeys } from "@/utils/query";

const BROWSE_GROUP_ORDER: NavGroupId[] = [
  "people",
  "fleet",
  "places",
  "planning",
  "ops",
  "finance",
  "system",
];

export function DashboardPage({
  maintenanceDue = null,
  profitabilitySlot = null,
}: {
  /** Server-computed forecast rows (null: no access or unavailable). */
  maintenanceDue?: MaintenanceDueCardData | null;
  /** Server-rendered Profitability card (gated + streamed on the server; renders nothing without access). */
  profitabilitySlot?: React.ReactNode;
}) {
  const { can, canModule, profile, activeRole, isPlatformOwner } = useOrg();
  const router = useRouter();
  const organisationId = useActiveOrgId();
  const { range, setPreset, setCustomRange } = useDateRangeFilter("this_week");
  const rangeHref = usePreservedRangeHref();
  const queryClient = useQueryClient();
  const { role: layoutRole, layout } = useDashboardLayout();

  // Share the overdue count with the nav badge (no extra query).
  useEffect(() => {
    if (organisationId && maintenanceDue)
      publishMaintenanceOverdue(queryClient, organisationId, maintenanceDue.overdue);
  }, [queryClient, organisationId, maintenanceDue]);

  const [fleet, setFleet] = useState<FleetFilterValue>("all");
  const countsQuery = useQuery({
    queryKey: organisationId
      ? fleet === "all"
        ? queryKeys.dashboard(organisationId)
        : [...queryKeys.dashboard(organisationId), fleet]
      : ["dashboard", "none"],
    queryFn: () => getDashboardCounts(organisationId!, fleet),
    enabled: Boolean(organisationId) && can("dashboard:view"),
    meta: primaryRouteQueryMeta,
  });

  const opsQuery = useQuery({
    queryKey: organisationId
      ? ["dashboard-ops", organisationId, range.from, range.toExclusive]
      : ["dashboard-ops", "none"],
    queryFn: () =>
      getDashboardOpsSummary(organisationId!, range.from, range.toExclusive),
    enabled:
      Boolean(organisationId) &&
      can("dashboard:view") &&
      (can("trips:view") || can("dispatch:view")),
    placeholderData: keepPreviousData,
    meta: primaryRouteQueryMeta,
  });

  const summaryAccess = {
    invoices: can("invoices:view") && canModule("billing"),
    vehicles: can("vehicles:view"),
    trips: can("trips:view") && can("drivers:view"),
    // Workshop rand amounts are admin-only (managers see dates/km only).
    maintenanceCosts:
      (isPlatformOwner || activeRole === "organisation_admin") &&
      can("maintenance:view") &&
      canModule("maintenance"),
  };
  const summaryQuery = useQuery({
    queryKey: organisationId
      ? ["dashboard-summary", organisationId, summaryAccess]
      : ["dashboard-summary", "none"],
    queryFn: () => getDashboardSummary(organisationId!, summaryAccess),
    enabled:
      Boolean(organisationId) &&
      can("dashboard:view") &&
      (summaryAccess.invoices ||
        summaryAccess.vehicles ||
        summaryAccess.trips ||
        summaryAccess.maintenanceCosts),
  });

  const showOpsSkeleton = useShowListSkeleton(opsQuery);
  const opsRefreshing = isRangeQueryRefreshing(opsQuery);
  const showCountsSkeleton = useShowListSkeleton(countsQuery);

  if (!organisationId) {
    return (
      <div>
        <PageHeader
          title="Dashboard"
          description="Overview of your organisation operations."
        />
        <EmptyState
          title="Select an organisation"
          description="Choose an organisation from the switcher to view dashboard counts."
        />
      </div>
    );
  }

  const counts = countsQuery.data;
  const ops = opsQuery.data;

  const firstName = profile.full_name?.trim().split(/\s+/)[0] ?? "";

  const quickLinks = [
    {
      href: rangeHref("/invoices"),
      label: "Invoices",
      show: can("invoices:view") && canModule("billing"),
    },
    {
      href: "/maintenance",
      label: "Maintenance",
      show: can("maintenance:view") && canModule("maintenance"),
    },
    {
      href: "/drivers",
      label: "Drivers",
      show: can("drivers:view"),
    },
    {
      href: rangeHref("/trips"),
      label: "Trips",
      show: can("trips:view"),
    },
    {
      href: rangeHref("/dispatch"),
      label: "Dispatch",
      show:
        can("dispatch:view") &&
        canModule("gps") &&
        !isHiddenRoute("/dispatch", { isPlatformOwner }),
    },
  ].filter((link) => link.show);

  const browseGroups = NAV_GROUPS.filter((group) =>
    BROWSE_GROUP_ORDER.includes(group.id)
  )
    .map((group) => ({
      ...group,
      items: MAIN_NAV.filter(
        (item) =>
          item.group === group.id &&
          item.href !== "/dashboard" &&
          !isHiddenRoute(item.href, { isPlatformOwner }) &&
          can(item.permission) &&
          canModule(item.module)
      ),
    }))
    .filter((group) => group.items.length > 0);

  const opsGrid = (o: NonNullable<typeof ops>, extra?: React.ReactNode) => (
  <div
    className="go-stagger grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]"
    data-testid="dashboard-kpi-strip"
  >
    <StatCard
      compact
      title="In progress"
      value={o.today_in_progress}
      icon={Bus}
      href={can("trips:view") ? rangeHref("/trips") : undefined}
    />
    <StatCard
      compact
      title="Assigned"
      value={o.today_assigned}
      href={can("trips:view") ? rangeHref("/trips") : undefined}
    />
    <StatCard
      compact
      title="Planned"
      value={o.today_planned}
      href={can("trips:view") ? rangeHref("/trips") : undefined}
    />
    <StatCard
      compact
      title="Completed"
      value={o.today_completed}
      href={can("trips:view") ? rangeHref("/trips") : undefined}
    />
    <StatCard
      compact
      className="col-span-2 xl:col-span-1"
      title={NO_DRIVER_LABEL}
      value={o.unassigned}
      description="Need a driver"
      icon={Radar}
      href={
        can("dispatch:view") && !isHiddenRoute("/dispatch", { isPlatformOwner })
          ? rangeHref("/dispatch")
          : can("trips:view")
            ? rangeHref("/trips")
            : undefined
      }
    />
    {extra}
  </div>
  );
  const orgGrid = () => (
  <div className="go-stagger grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
    <StatCard
      compact
      title="Drivers"
      value={counts?.drivers ?? 0}
      icon={CircleUser}
      href={can("drivers:view") ? "/drivers" : undefined}
    />
    <StatCard
      compact
      title="Vehicles"
      value={counts?.vehicles ?? 0}
      icon={Car}
      href={can("vehicles:view") ? "/vehicles" : undefined}
    />
    <StatCard
      compact
      title="Companies"
      value={counts?.companies ?? 0}
      icon={Building2}
      href={can("companies:view") ? "/companies" : undefined}
    />
  </div>
  );

  const showOpsPeriod = (can("trips:view") || can("dispatch:view")) && can("dashboard:view");
  const periodPicker = (
    <div className="w-full sm:w-auto sm:max-w-2xl" data-testid="dashboard-period">
      <DateRangeFilter
        range={range}
        onPresetChange={setPreset}
        onCustomChange={setCustomRange}
        updating={opsRefreshing}
        className="sm:items-end"
      />
    </div>
  );

  if (layout.order !== null) {
    const ctx = { can, canModule };
    const order = cardsToRender(layoutRole, layout).filter((id) => isCardAvailable(id, ctx));
    const sd = summaryQuery.data;
    const rangeLabel = formatRangeLabel(range);
    const wide = new Set<string>(["ops_counts", "org_counts", "maintenance_due", "compliance_expiries", "trips_by_status"]);
    const node = (id: CardId): React.ReactNode => {
      switch (id) {
        case "unpaid_invoices":
          return sd?.invoices && sd.invoices.count > 0 ? (
            <DashboardSummaryCards summary={{ ...sd, vehiclesDue: null }} />
          ) : null;
        case "vehicle_papers":
          return sd?.vehiclesDue ? <DashboardSummaryCards summary={{ ...sd, invoices: null }} /> : null;
        case "driver_trips":
          return sd?.driverTrips ? <DriverTripsChart drivers={sd.driverTrips} /> : null;
        case "invoice_totals":
          return sd?.invoiceStatusTotals ? <InvoiceTotalsChart totals={sd.invoiceStatusTotals} /> : null;
        case "workshop_costs":
          return sd?.maintenanceCosts && summaryAccess.maintenanceCosts ? (
            <MaintenanceCostsChart months={sd.maintenanceCosts} />
          ) : null;
        case "maintenance_due":
          return maintenanceDue ? <MaintenanceDueCard data={maintenanceDue} /> : null;
        case "ops_counts":
          return ops ? (
            <div>
              <h2 className="mb-3 font-sans font-semibold text-lg">Operations · {rangeLabel}</h2>
              {opsGrid(ops)}
            </div>
          ) : showOpsSkeleton ? (
            <CardGridSkeleton cards={5} />
          ) : null;
        case "trips_by_status":
          return ops ? <TripsByStatusChart ops={ops} rangeLabel={rangeLabel} /> : null;
        case "org_counts":
          return counts ? (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-sans font-semibold text-lg">Organisation</h2>
                <FleetFilter value={fleet} onChange={setFleet} />
              </div>
              {orgGrid()}
            </div>
          ) : showCountsSkeleton ? (
            <CardGridSkeleton cards={3} />
          ) : null;
        case "compliance_expiries":
          return <ComplianceExpiriesCard organisationId={organisationId} />;
        case "fuel_litres":
          return <FuelLitresCard organisationId={organisationId} from={range.from} toExclusive={range.toExclusive} rangeLabel={rangeLabel} />;
        case "fuel_cost":
          return <FuelCostCard organisationId={organisationId} from={range.from} toExclusive={range.toExclusive} rangeLabel={rangeLabel} />;
        default:
          return null;
      }
    };
    const needsRange = order.some((id) => ["ops_counts", "trips_by_status", "fuel_litres", "fuel_cost"].includes(id));
    return (
      <div className="space-y-8" data-testid="dashboard-custom">
        <PageHeader
          title={firstName ? `${greetingWord()}, ${firstName}` : "Dashboard"}
          description="Overview of your organisation operations."
          actions={needsRange ? periodPicker : undefined}
        />
        {/* Near the top: visible at a glance. Renders nothing without access. */}
        {profitabilitySlot}
        <div className="grid gap-3 sm:grid-cols-2">
          {order.map((id) => {
            const n = node(id);
            return n ? (
              <div key={id} data-card={id} className={wide.has(id) ? "min-w-0 sm:col-span-2" : "min-w-0"}>
                {n}
              </div>
            ) : null;
          })}
        </div>
        {order.length === 0 ? (
          <EmptyState title="No cards shown" description="Choose cards in Settings > My account > Dashboard." />
        ) : null}
        {quickLinks.length ? (
          <CompactSelect
            className="lg:hidden"
            label="Jump to"
            value=""
            placeholder="Choose a page"
            options={quickLinks.map((l) => ({ value: l.href, label: l.label }))}
            onChange={(href) => router.push(href)}
          />
        ) : null}
        {browseGroups.length ? (
          <details className="group space-y-6 md:hidden">
            <summary className="cursor-pointer list-none font-sans font-semibold text-lg">All modules</summary>
            {browseGroups.map((group) => (
              <div key={group.id}>
                <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{group.label}</h3>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={rangeHref(item.href)}
                        className="flex items-center gap-3 rounded-xl border border-border/80 bg-card px-3 py-3 text-sm transition-colors hover:bg-muted/40"
                      >
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="font-medium">{item.title}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </details>
        ) : null}
      </div>
    );
  }

  const sdata = summaryQuery.data;
  const hasCharts =
    Boolean(ops && showOpsPeriod) ||
    Boolean(
      sdata &&
        ((sdata.invoiceStatusTotals && summaryAccess.invoices) ||
          (sdata.maintenanceCosts && summaryAccess.maintenanceCosts) ||
          (sdata.driverTrips && summaryAccess.trips))
    );

  return (
    <div className="space-y-8">
      <PageHeader
        title={firstName ? `${greetingWord()}, ${firstName}` : "Dashboard"}
        description="Overview of your organisation operations."
        actions={showOpsPeriod ? periodPicker : undefined}
      />

      {/* Near the top: visible at a glance. Renders nothing without access. */}
      {profitabilitySlot}

      {/* One KPI strip above the charts: operations for the period + summary cards. */}
      {showOpsPeriod ? (
        <AdminQueryGate
          label="Loading operations"
          isLoading={showOpsSkeleton}
          isFetching={opsQuery.isFetching}
          isError={opsQuery.isError}
          data={opsQuery.data}
          error={opsQuery.error}
          onRetry={() => {
            void opsQuery.refetch();
          }}
          skeleton={
            <CardGridSkeleton
              cards={5}
              className="go-stagger grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-5"
            />
          }
        >
          {ops ? (
            <RangeQueryBody query={opsQuery} refreshing={opsRefreshing}>
              <section aria-label="Key figures">
                <h2 className="mb-3 font-sans font-semibold text-lg">
                  Operations · {formatRangeLabel(range)}
                </h2>
                {opsGrid(ops, sdata ? <DashboardSummaryCards inline summary={sdata} /> : null)}
              </section>
            </RangeQueryBody>
          ) : null}
        </AdminQueryGate>
      ) : sdata ? (
        <DashboardSummaryCards summary={sdata} />
      ) : null}

      {hasCharts ? (
        <div className="grid gap-3 sm:grid-cols-2" data-testid="dashboard-visuals">
          {ops && showOpsPeriod ? <TripsByStatusChart ops={ops} rangeLabel={formatRangeLabel(range)} /> : null}
          {sdata && summaryAccess.trips && sdata.driverTrips ? <DriverTripsChart drivers={sdata.driverTrips} /> : null}
          {sdata && summaryAccess.invoices && sdata.invoiceStatusTotals ? <InvoiceTotalsChart totals={sdata.invoiceStatusTotals} /> : null}
          {sdata && summaryAccess.maintenanceCosts && sdata.maintenanceCosts ? <MaintenanceCostsChart months={sdata.maintenanceCosts} /> : null}
        </div>
      ) : null}

      {maintenanceDue && can("maintenance:view") && canModule("maintenance") ? (
        <MaintenanceDueCard data={maintenanceDue} />
      ) : null}

      {quickLinks.length ? (
        <>
        <CompactSelect
          className="lg:hidden"
          label="Jump to"
          value=""
          placeholder="Choose a page"
          options={quickLinks.map((l) => ({ value: l.href, label: l.label }))}
          onChange={(href) => router.push(href)}
        />
        </>
      ) : null}

      <AdminQueryGate
        label="Loading organisation"
        isLoading={showCountsSkeleton}
        isFetching={countsQuery.isFetching}
        isError={countsQuery.isError}
        data={countsQuery.data}
        error={countsQuery.error}
        onRetry={() => {
          void countsQuery.refetch();
        }}
        skeleton={<CardGridSkeleton cards={6} />}
      >
        <RangeQueryBody query={countsQuery}>
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-sans font-semibold text-lg">Organisation</h2>
                <FleetFilter value={fleet} onChange={setFleet} />
              </div>
          {orgGrid()}
        </div>
        </RangeQueryBody>
      </AdminQueryGate>

      {browseGroups.length ? (
        <details className="group space-y-6 md:hidden">
          <summary className="cursor-pointer list-none font-sans font-semibold text-lg">
            All modules
          </summary>
          {browseGroups.map((group) => (
            <div key={group.id}>
              <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {group.label}
              </h3>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={rangeHref(item.href)}
                      className="flex items-center gap-3 rounded-xl border border-border/80 bg-card px-3 py-3 text-sm transition-colors hover:bg-muted/40"
                    >
                      <Icon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="font-medium">{item.title}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </details>
      ) : null}
    </div>
  );
}
