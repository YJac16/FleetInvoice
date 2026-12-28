"use client";

import Link from "next/link";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { setOrgPlanAction } from "@/app/(dashboard)/platform/actions";
import { FlagsPanel } from "@/features/platform/components/flags-panel";
import { PlanDistributionChart } from "@/features/platform/components/plan-chart";
import { ReasonDialog } from "@/features/platform/components/reason-dialog";
import { PLAN_CODES, PLAN_LABELS, type PlanCode } from "@/features/platform/lib/plans";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { PlatformAuditEntry, PlatformData, PlatformOrg } from "@/lib/platform/server";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "organisations", label: "Organisations" },
  { id: "flags", label: "Feature flags" },
  { id: "audit", label: "Audit log" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const nf = new Intl.NumberFormat("en-ZA");

function Stat({ title, value, note }: { title: string; value: number; note?: string }) {
  return (
    <Card size="sm" className="min-w-0 rounded-2xl shadow-none">
      <CardHeader className="px-3 pb-0">
        <CardTitle className="text-xs font-medium text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-3">
        <div className="text-2xl font-semibold tabular-nums">{nf.format(value)}</div>
        {note ? <p className="text-[11px] text-muted-foreground">{note}</p> : null}
      </CardContent>
    </Card>
  );
}

function PlanPill({ code }: { code: string | null }) {
  const key = code ?? "none";
  const cls: Record<string, string> = {
    scale: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200",
    growth: "bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-200",
    starter: "bg-slate-200 text-slate-800 dark:bg-slate-500/25 dark:text-slate-200",
    none: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
  };
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", cls[key] ?? cls.none)}>
      {PLAN_LABELS[key] ?? key}
    </span>
  );
}

function stateText(state: Record<string, unknown> | null): string {
  if (!state) return "—";
  const parts = Object.entries(state).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v === null ? "none" : String(v)}`);
  return parts.length ? parts.join(", ") : "—";
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" });
}

function OrgsPanel({ orgs }: { orgs: PlatformOrg[] }) {
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<PlatformOrg | null>(null);
  const [plan, setPlan] = useState<PlanCode>("starter");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? orgs.filter((o) => `${o.name} ${o.slug} ${o.plan_code ?? ""}`.toLowerCase().includes(q)) : orgs;
  }, [orgs, query]);

  function openChange(org: PlatformOrg) {
    setTarget(org);
    setPlan((PLAN_CODES.find((p) => p !== org.plan_code) ?? "starter") as PlanCode);
  }

  return (
    <div className="space-y-3">
      <div className="relative sm:max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search organisations"
          aria-label="Search organisations"
          className="h-10 pl-9"
        />
      </div>

      {visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No organisations match.</p>
      ) : (
        <ul className="space-y-2">
          {visible.map((o) => (
            <li key={o.id} className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium">{o.name}</span>
                  <PlanPill code={o.plan_code} />
                  {o.status !== "active" ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{o.status}</span>
                  ) : null}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {o.slug} · {o.vehicle_count} {o.vehicle_count === 1 ? "vehicle" : "vehicles"} · {o.user_count}{" "}
                  {o.user_count === 1 ? "user" : "users"}
                  {o.subscription_status && o.subscription_status !== "active" ? ` · subscription ${o.subscription_status}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="h-9 flex-1 sm:flex-none" onClick={() => openChange(o)}>
                  Change plan
                </Button>
                <Link
                  href="/organisations"
                  className="inline-flex h-9 flex-1 items-center justify-center rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted sm:flex-none"
                >
                  Open
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ReasonDialog
        key={target?.id ?? "none"}
        open={target !== null}
        onOpenChange={(o) => (!o ? setTarget(null) : undefined)}
        title={target ? `Change plan for ${target.name}` : "Change plan"}
        description={
          target
            ? `Currently ${PLAN_LABELS[target.plan_code ?? "none"]}. Takes effect immediately and is recorded in the platform audit log.`
            : ""
        }
        confirmLabel="Switch plan"
        onConfirm={async (reason) => {
          if (!target) return "Nothing to change.";
          const res = await setOrgPlanAction({ organisationId: target.id, planCode: plan, reason });
          if (!res.ok) return res.error;
          toast.success(`${target.name} is now on ${PLAN_LABELS[plan]}`);
          return null;
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          New plan
          <select
            value={plan}
            onChange={(e) => setPlan(e.target.value as PlanCode)}
            className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
          >
            {PLAN_CODES.map((p) => (
              <option key={p} value={p} disabled={p === target?.plan_code}>
                {PLAN_LABELS[p]}
                {p === target?.plan_code ? " (current)" : ""}
              </option>
            ))}
          </select>
        </label>
      </ReasonDialog>
    </div>
  );
}

function AuditPanel({ entries }: { entries: PlatformAuditEntry[] }) {
  if (entries.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No platform changes recorded yet.</p>;
  }
  return (
    <>
      <div className="hidden overflow-x-auto rounded-xl border lg:block">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              {["When", "Actor", "Action", "Target", "Before", "After", "Reason"].map((h) => (
                <th key={h} className="px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className="border-b align-top last:border-0">
                <td className="px-3 py-2 whitespace-nowrap">{when(e.created_at)}</td>
                <td className="px-3 py-2 break-all">{e.actor_email ?? "—"}</td>
                <td className="px-3 py-2 font-mono text-xs">{e.action}</td>
                <td className="px-3 py-2">{e.target_organisation_name ?? e.target_key ?? "—"}</td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{stateText(e.before_state)}</td>
                <td className="px-3 py-2 text-xs">{stateText(e.after_state)}</td>
                <td className="px-3 py-2">{e.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 lg:hidden">
        {entries.map((e) => (
          <li key={e.id} className="min-w-0 rounded-xl border bg-card p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs">{e.action}</span>
              <span className="text-xs text-muted-foreground">{when(e.created_at)}</span>
            </div>
            <p className="mt-1 font-medium break-words">{e.target_organisation_name ?? e.target_key ?? "—"}</p>
            <p className="text-xs break-all text-muted-foreground">by {e.actor_email ?? "unknown"}</p>
            <p className="mt-1 text-xs break-words">
              <span className="text-muted-foreground">Before:</span> {stateText(e.before_state)}
            </p>
            <p className="text-xs break-words">
              <span className="text-muted-foreground">After:</span> {stateText(e.after_state)}
            </p>
            <p className="mt-1 break-words">“{e.reason}”</p>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PlatformPage({ data }: { data: PlatformData }) {
  const [tab, setTab] = useState<TabId>("overview");
  const o = data.overview;

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Platform control centre"
        description="Private to the platform owner. Changes here are recorded in the platform audit log, which tenants can never see."
      />

      <div role="tablist" aria-label="Platform sections" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 sm:inline-grid sm:grid-cols-4">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={cn(
              "h-9 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors",
              tab === t.id ? "bg-card text-foreground shadow-xs ring-1 ring-foreground/10" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "overview" ? (
          <div className="space-y-6">
            <section aria-label="Totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat title="Organisations" value={o.organisations} note={`${o.active_organisations} active`} />
              <Stat title="Active users" value={o.active_users} />
              <Stat title="Vehicles" value={o.vehicles} note={`${nf.format(o.drivers)} drivers`} />
              <Stat title="Trips" value={o.trips_total} note={`${nf.format(o.trips_30d)} in the last 30 days`} />
              <Stat title="Invoices" value={o.invoices_total} note={`${nf.format(o.invoices_30d)} in the last 30 days`} />
            </section>
            <Card className="rounded-2xl shadow-none">
              <CardHeader>
                <CardTitle className="text-base">Plan distribution</CardTitle>
              </CardHeader>
              <CardContent>
                <PlanDistributionChart distribution={o.plan_distribution} />
              </CardContent>
            </Card>
          </div>
        ) : null}
        {tab === "organisations" ? <OrgsPanel orgs={data.orgs} /> : null}
        {tab === "flags" ? <FlagsPanel flags={data.flags} orgs={data.orgs} /> : null}
        {tab === "audit" ? <AuditPanel entries={data.audit} /> : null}
      </div>
    </div>
  );
}
