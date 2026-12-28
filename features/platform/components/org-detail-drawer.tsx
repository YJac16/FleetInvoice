"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { getOrgDetailAction, setFeatureFlagAction } from "@/app/(platform)/platform/actions";
import { PlanChangeDialog } from "@/features/platform/components/plan-change-dialog";
import { ReasonDialog } from "@/features/platform/components/reason-dialog";
import { PLAN_LABELS } from "@/features/platform/lib/plans";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import type { OrgCounts, PlatformOrgDetail } from "@/lib/platform/server";

const nf = new Intl.NumberFormat("en-ZA");
const COUNT_ROWS: { key: keyof OrgCounts; label: string }[] = [
  { key: "members", label: "Members" },
  { key: "drivers", label: "Drivers" },
  { key: "vehicles", label: "Vehicles" },
  { key: "trips", label: "Trips" },
  { key: "invoices", label: "Invoices" },
];

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" });

function stateText(state: Record<string, unknown> | null): string {
  if (!state) return "—";
  const parts = Object.entries(state).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v === null ? "none" : String(v)}`);
  return parts.length ? parts.join(", ") : "—";
}

type FlagChange = { key: string; label: string; enabled: boolean | null };

/** In-hub Org Detail slide-over. Data from platform_org_detail; changes reuse the audited plan and flag actions. */
export function OrgDetailDrawer({ orgId, onClose }: { orgId: string | null; onClose: () => void }) {
  const router = useRouter();
  const [detail, setDetail] = useState<PlatformOrgDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [flagChange, setFlagChange] = useState<FlagChange | null>(null);

  const load = useCallback(async (id: string) => {
    const res = await getOrgDetailAction(id);
    if (res.ok) {
      setDetail(res.data);
      setError(null);
    } else {
      setError(res.error);
    }
  }, []);

  useEffect(() => {
    setDetail(null);
    setError(null);
    if (orgId) void load(orgId);
  }, [orgId, load]);

  const refresh = () => {
    if (orgId) void load(orgId);
    router.refresh();
  };

  const org = detail?.organisation;
  const sub = detail?.subscription;

  return (
    <Sheet open={orgId !== null} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <SheetContent side="right" className="w-[min(28rem,calc(100vw-1rem))] bg-background p-4 text-foreground">
        <SheetHeader className="p-0 pr-10">
          <SheetTitle>{org?.name ?? "Organisation"}</SheetTitle>
          <SheetDescription>{org ? `${org.slug} · created ${when(org.created_at)}` : "Loading details"}</SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-4">
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {!detail && !error ? <p className="text-sm text-muted-foreground">Loading…</p> : null}

          {detail && org ? (
            <>
              <section aria-label="Plan" className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground uppercase">Plan and billing</h3>
                <div className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{sub ? sub.plan_name : "No plan"}</p>
                    <p className="text-xs text-muted-foreground">
                      {sub ? `Subscription ${sub.status}${sub.cancel_at_period_end ? " · cancels at period end" : ""}` : "No subscription"} ·
                      organisation {org.status}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" className="h-9" onClick={() => setPlanOpen(true)}>
                    Change plan
                  </Button>
                </div>
              </section>

              <section aria-label="Counts" className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground uppercase">Usage</h3>
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 font-medium">&nbsp;</th>
                      <th className="py-1 text-right font-medium">Total</th>
                      <th className="py-1 text-right font-medium">Last 30 days</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {COUNT_ROWS.map((r) => (
                      <tr key={r.key} className="border-t">
                        <td className="py-1.5">{r.label}</td>
                        <td className="py-1.5 text-right">{nf.format(detail.counts.total[r.key])}</td>
                        <td className="py-1.5 text-right">{nf.format(detail.counts.last_30d[r.key])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              <section aria-label="Feature flags" className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground uppercase">Feature flags for this organisation</h3>
                {detail.flags.length === 0 ? <p className="text-sm text-muted-foreground">No flags registered.</p> : null}
                <ul className="divide-y rounded-xl border">
                  {detail.flags.map((f) => (
                    <li key={f.key} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium break-words">{f.label}</p>
                        <p className="text-xs text-muted-foreground">
                          App-wide {f.default_enabled ? "on" : "off"} ·{" "}
                          {f.override === null ? "no override" : `override ${f.override ? "on" : "off"}`} · effective{" "}
                          <span className="font-medium text-foreground">{f.effective ? "on" : "off"}</span>
                        </p>
                      </div>
                      <Switch
                        checked={f.effective}
                        aria-label={`${f.label} for ${org.name}`}
                        onCheckedChange={(v) => setFlagChange({ key: f.key, label: f.label, enabled: Boolean(v) })}
                      />
                      {f.override !== null ? (
                        <Button size="sm" variant="ghost" onClick={() => setFlagChange({ key: f.key, label: f.label, enabled: null })}>
                          Clear
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>

              <section aria-label="Recent platform changes" className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground uppercase">Recent platform changes</h3>
                {detail.audit.length === 0 ? <p className="text-sm text-muted-foreground">None recorded for this organisation.</p> : null}
                <ul className="space-y-2">
                  {detail.audit.map((a) => (
                    <li key={a.id} className="min-w-0 rounded-xl border p-3 text-xs">
                      <div className="flex flex-wrap justify-between gap-1">
                        <span className="font-mono">{a.action}</span>
                        <span className="text-muted-foreground">{when(a.created_at)}</span>
                      </div>
                      <p className="mt-1 break-words">
                        <span className="text-muted-foreground">Before:</span> {stateText(a.before_state)}
                      </p>
                      <p className="break-words">
                        <span className="text-muted-foreground">After:</span> {stateText(a.after_state)}
                      </p>
                      <p className="mt-1 break-words">“{a.reason}”</p>
                      <p className="break-all text-muted-foreground">by {a.actor_email ?? "unknown"}</p>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          ) : null}
        </div>

        <PlanChangeDialog
          target={planOpen && org ? { id: org.id, name: org.name, plan_code: sub?.plan_code ?? null } : null}
          onClose={() => setPlanOpen(false)}
          onDone={refresh}
        />
        <ReasonDialog
          key={flagChange ? `${flagChange.key}:${String(flagChange.enabled)}` : "none"}
          open={flagChange !== null}
          onOpenChange={(o) => (!o ? setFlagChange(null) : undefined)}
          title="Change feature flag"
          description={
            flagChange && org
              ? flagChange.enabled === null
                ? `Clear the override for ${org.name}. It will follow the app-wide setting again.`
                : `Turn "${flagChange.label}" ${flagChange.enabled ? "on" : "off"} for ${org.name} only.`
              : ""
          }
          confirmLabel="Confirm change"
          onConfirm={async (reason) => {
            if (!flagChange || !org) return "Nothing to change.";
            const res = await setFeatureFlagAction({
              key: flagChange.key,
              organisationId: org.id,
              enabled: flagChange.enabled,
              reason,
            });
            if (!res.ok) return res.error;
            toast.success("Feature flag updated");
            refresh();
            return null;
          }}
        />
        <p className="sr-only">{org ? `${PLAN_LABELS[sub?.plan_code ?? "none"]} plan` : ""}</p>
      </SheetContent>
    </Sheet>
  );
}
