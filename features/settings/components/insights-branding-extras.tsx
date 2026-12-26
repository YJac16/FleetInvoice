"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FlagRow } from "@/features/settings/components/drivers-vehicles-extras";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import { accentForTheme, parseAccent, parseFuelPct } from "@/features/settings/lib/insights-branding";
import { patchOrgCompany } from "@/services/org-company.service";
import { getInsightsState } from "@/services/org-extras.service";
import { getErrorMessage } from "@/utils/errors";

const noteOff = (id: string) => (
  <p className="text-xs text-muted-foreground" data-testid={`${id}-disabled-note`}>Switched off, so the controls below are locked. Turn the setting on first.</p>
);

/**
 * Settings > Organisation > Insights and branding (N8, N9, N10). Three independent flags, all off by
 * default. While one is off its controls are shown locked with a note and nothing in the app changes.
 */
export function InsightsBrandingCard({ organisationId }: { organisationId: string }) {
  const qc = useQueryClient();
  const { isPlatformOwner, activeRole } = useOrg();
  const key = ["insights-state", organisationId];
  const q = useQuery({ queryKey: key, queryFn: () => getInsightsState(organisationId), retry: false });
  const s = q.data;
  const isAdmin = activeRole === "organisation_admin" || isPlatformOwner;
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: key });
    await qc.invalidateQueries({ queryKey: ["fuel-income-threshold"] });
    await qc.invalidateQueries({ queryKey: ["brand-accent"] });
    await qc.invalidateQueries({ queryKey: ["csv-export-flag"] });
  };
  const onError = (e: unknown) => toast.error(getErrorMessage(e));
  const flag = useMutation({
    mutationFn: (v: { key: "feature_fuel_income_flag" | "feature_brand_accent" | "feature_csv_export"; on: boolean }) => patchOrgCompany(organisationId, { [v.key]: v.on }),
    onSuccess: async () => {
      await refresh();
      toast.success("Setting saved");
    },
    onError,
  });

  const [pct, setPct] = useState("");
  const [accent, setAccent] = useState("");
  useEffect(() => {
    if (q.isSuccess) {
      setPct(s?.fuelPct == null ? "" : String(s.fuelPct));
      setAccent(s?.accent ?? "");
    }
  }, [q.isSuccess, s]);
  const pctCheck = parseFuelPct(pct);
  const accentCheck = parseAccent(accent);
  const savePct = useMutation({
    mutationFn: async () => {
      if (!pctCheck.ok) throw new Error(pctCheck.message);
      await patchOrgCompany(organisationId, { fuel_income_flag_pct: pctCheck.value });
    },
    onSuccess: async () => {
      await refresh();
      toast.success("Fuel threshold saved");
    },
    onError,
  });
  const saveAccent = useMutation({
    mutationFn: async () => {
      if (!accentCheck.ok) throw new Error(accentCheck.message);
      await patchOrgCompany(organisationId, { brand_accent_color: accentCheck.value });
    },
    onSuccess: async () => {
      await refresh();
      toast.success("Accent colour saved");
    },
    onError,
  });

  const fuelOn = s?.fuelFlagOn === true;
  const accentOn = s?.accentFlagOn === true;
  const csvOn = s?.csvOn === true;
  const light = accentCheck.ok && accentCheck.value ? accentForTheme(accentCheck.value, "light") : null;
  const dark = accentCheck.ok && accentCheck.value ? accentForTheme(accentCheck.value, "dark") : null;
  const onCount = [fuelOn, accentOn, csvOn].filter(Boolean).length;

  return (
    <CollapsibleCard
      id="insights-branding"
      wide
      title="Insights, branding and exports"
      summary={q.isLoading ? "Loading…" : onCount === 0 ? "All off: dashboards and lists are unchanged." : `${onCount} of 3 on.`}
    >
      <section aria-labelledby="ib-fuel" className="space-y-3">
        <h3 id="ib-fuel" className="font-sans text-sm font-semibold">Fuel against income</h3>
        <FlagRow id="ib-fuel-flag" title="Flag high fuel spend" flagOn={fuelOn} loading={q.isLoading} pending={flag.isPending} offText="Off. No fuel flag is shown." onChange={(on) => flag.mutate({ key: "feature_fuel_income_flag", on })} />
        {!fuelOn && !q.isLoading ? noteOff("ib-fuel") : null}
        <p className="text-sm text-muted-foreground">Admins and managers see a flag on the Fuel cost card when fuel is more than this share of the period&rsquo;s issued and paid invoices. Drivers never see it.</p>
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            savePct.mutate();
          }}
        >
          <label className="min-w-0 flex-1 space-y-1 text-xs text-muted-foreground">
            Flag when fuel is above (% of income)
            <Input className="min-h-11" inputMode="decimal" value={pct} disabled={!fuelOn || !isAdmin} onChange={(e) => setPct(e.target.value)} placeholder="e.g. 30" aria-describedby="ib-pct-h" />
          </label>
          <Button type="submit" className="min-h-11" disabled={!fuelOn || !isAdmin || !pctCheck.ok || savePct.isPending}>Save threshold</Button>
        </form>
        <p id="ib-pct-h" className="text-xs text-muted-foreground">{pctCheck.ok ? "Blank means no flag." : pctCheck.message}</p>
      </section>

      <section aria-labelledby="ib-accent" className="space-y-3 border-t pt-4">
        <h3 id="ib-accent" className="font-sans text-sm font-semibold">Brand accent colour</h3>
        <FlagRow id="ib-accent-flag" title="Use our accent colour" flagOn={accentOn} loading={q.isLoading} pending={flag.isPending} offText="Off. The standard GoOps blue is used." onChange={(on) => flag.mutate({ key: "feature_brand_accent", on })} />
        {!accentOn && !q.isLoading ? noteOff("ib-accent") : null}
        <p className="text-sm text-muted-foreground">Changes accents only (buttons, links, focus ring, active menu item). It is adjusted automatically so text stays readable in light and dark. Client-facing pages keep the client&rsquo;s own brand.</p>
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            saveAccent.mutate();
          }}
        >
          <label className="min-w-0 flex-1 space-y-1 text-xs text-muted-foreground">
            Accent colour (#RRGGBB)
            <Input className="min-h-11" value={accent} maxLength={7} disabled={!accentOn || !isAdmin} onChange={(e) => setAccent(e.target.value)} placeholder="#0A7C66" aria-describedby="ib-accent-h" />
          </label>
          <Button type="submit" className="min-h-11" disabled={!accentOn || !isAdmin || !accentCheck.ok || saveAccent.isPending}>Save colour</Button>
        </form>
        <p id="ib-accent-h" className="text-xs text-muted-foreground">{accentCheck.ok ? "Blank means the standard blue." : accentCheck.message}</p>
        {light && dark ? (
          <div className="grid gap-2 sm:grid-cols-2" data-testid="accent-preview">
            {([["Light", light, "#FFFFFF"], ["Dark", dark, "#0B1F3B"]] as const).map(([name, a, bg]) => (
              <div key={name} className="flex items-center justify-between gap-3 rounded-lg border p-3" style={{ background: bg }}>
                <span className="text-sm" style={{ color: a.accent }}>{name}: link text</span>
                <span className="rounded-md px-3 py-1.5 text-sm font-medium" style={{ background: a.accent, color: a.foreground }}>Button</span>
                <span className="sr-only">Contrast {a.contrast.toFixed(1)} to 1</span>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="ib-csv" className="space-y-3 border-t pt-4">
        <h3 id="ib-csv" className="font-sans text-sm font-semibold">CSV export</h3>
        <FlagRow id="ib-csv-flag" title="Export buttons on lists" flagOn={csvOn} loading={q.isLoading} pending={flag.isPending} offText="Off. No export buttons are shown." onChange={(on) => flag.mutate({ key: "feature_csv_export", on })} />
        {!csvOn && !q.isLoading ? noteOff("ib-csv") : null}
        <p className="text-sm text-muted-foreground">
          Adds an Export CSV button to the Trips, Invoices, Fuel and Maintenance lists for admins and managers. The file holds what the screen shows: fuel amounts only for finance roles, and never anything a driver cannot see.
        </p>
      </section>
    </CollapsibleCard>
  );
}
