import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Route-loading skeletons. Shapes follow the real pages (PageHeader spacing, toolbar, rows,
 * KPI grid) so content swaps in without layout shift. Grey bars only: no numbers, no money.
 */

function Frame({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className={cn("min-w-0", className)}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

function TitleBar({ withAction = true }: { withAction?: boolean }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-2">
        <Skeleton className="h-8 w-48 sm:h-9 sm:w-64" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      {withAction ? <Skeleton className="h-11 w-32 rounded-lg" /> : null}
    </div>
  );
}

function Toolbar() {
  return (
    <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className={cn("h-11 w-full rounded-lg", i > 1 && "hidden sm:block")} />
      ))}
    </div>
  );
}

function Rows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="divide-y rounded-xl border bg-card">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 p-4">
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-3 w-56 max-w-full" />
          </div>
          <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
          <Skeleton className="hidden h-4 w-16 lg:block" />
        </div>
      ))}
    </div>
  );
}

function KpiGrid({ cards = 4 }: { cards?: number }) {
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Array.from({ length: cards }).map((_, i) => (
        <div key={i} className="space-y-3 rounded-2xl border border-border/80 bg-card p-3 sm:p-4">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-3 w-full max-w-[10rem]" />
        </div>
      ))}
    </div>
  );
}

/** Title, toolbar and rows: the generic office list page. */
export function PageSkeleton({ label = "Loading page", toolbar = true, rows = 6 }: { label?: string; toolbar?: boolean; rows?: number }) {
  return (
    <Frame label={label}>
      <TitleBar />
      {toolbar ? <Toolbar /> : null}
      <Rows rows={rows} />
    </Frame>
  );
}

/** Title, KPI grid and rows: dashboard and summary pages. */
export function CardsSkeleton({ label = "Loading summary", cards = 4, rows = 4 }: { label?: string; cards?: number; rows?: number }) {
  return (
    <Frame label={label}>
      <TitleBar withAction={false} />
      <KpiGrid cards={cards} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-56 w-full rounded-2xl" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
      <div className="mt-6">
        <Rows rows={rows} />
      </div>
    </Frame>
  );
}

/** Tab strip and form fields: settings and profile. */
export function FormSkeleton({ label = "Loading form" }: { label?: string }) {
  return (
    <Frame label={label} className="max-w-3xl">
      <TitleBar withAction={false} />
      <div className="mb-6 flex gap-2">
        <Skeleton className="h-11 w-32 rounded-lg" />
        <Skeleton className="h-11 w-32 rounded-lg" />
      </div>
      <div className="space-y-5 rounded-2xl border bg-card p-4 sm:p-6">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        ))}
        <Skeleton className="h-11 w-32 rounded-lg" />
      </div>
    </Frame>
  );
}

/** Narrow mobile cards: every /driver/* route. */
export function DriverSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <Frame label={label} className="mx-auto max-w-lg">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-3 w-32" />
        </div>
      </div>
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="space-y-3 rounded-xl border bg-card p-4">
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-3 w-56 max-w-full" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** KPI strip, filters and rows: the incidents list. */
export function ListWithKpisSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <Frame label={label}>
      <TitleBar />
      <KpiGrid cards={3} />
      <Toolbar />
      <Rows rows={5} />
    </Frame>
  );
}

/** Tab strip and rows: maintenance sections. */
export function TabsRowsSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <Frame label={label}>
      <TitleBar />
      <div className="mb-4 flex gap-2 overflow-hidden">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-11 w-28 shrink-0 rounded-lg" />
        ))}
      </div>
      <Rows rows={6} />
    </Frame>
  );
}

/** Summary cards then rows: invoices. */
export function SummaryRowsSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <Frame label={label}>
      <TitleBar />
      <KpiGrid cards={4} />
      <Toolbar />
      <Rows rows={6} />
    </Frame>
  );
}
