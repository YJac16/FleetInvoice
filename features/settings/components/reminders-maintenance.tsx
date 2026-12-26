"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { BusyButton } from "@/components/ui/busy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listIntervalSettingsAction, saveVehicleIntervalAction } from "@/features/maintenance/actions";
import { IntervalEditor } from "@/features/maintenance/components/interval-editor";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import { getOrgThresholdRow, patchOrgCompany } from "@/services/org-company.service";
import { listVehicles } from "@/services/vehicles.service";
import { getErrorMessage } from "@/utils/errors";

const parseDays = (v: string): number | null => (/^\d+$/.test(v.trim()) && Number(v) <= 365 ? Number(v) : null);

/** M10 + M12: two day thresholds, defaults 30 (= today). Saved through settings_patch_org_settings. */
export function RemindersCard({ organisationId }: { organisationId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["org-thresholds-row", organisationId], queryFn: () => getOrgThresholdRow(organisationId) });
  const [lead, setLead] = useState("30");
  const [soon, setSoon] = useState("30");
  useEffect(() => {
    if (q.isSuccess) {
      setLead(String(q.data?.reminder_lead_days ?? 30));
      setSoon(String(q.data?.maintenance_due_soon_days ?? 30));
    }
  }, [q.isSuccess, q.data]);
  const save = useMutation({
    mutationFn: async () => {
      const a = parseDays(lead);
      const b = parseDays(soon);
      if (a === null || b === null) throw new Error("Enter whole days from 0 to 365.");
      await patchOrgCompany(organisationId, { reminder_lead_days: a, maintenance_due_soon_days: b });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["org-thresholds-row", organisationId] });
      await qc.invalidateQueries({ queryKey: ["alerts"] });
      toast.success("Reminder settings saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  return (
    <CollapsibleCard id="reminders" title="Reminders" summary={`Expiry reminders ${lead} days, maintenance due soon ${soon} days`}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="space-y-2">
          <Label htmlFor="rem-lead">Expiring-soon lead time (days)</Label>
          <Input id="rem-lead" inputMode="numeric" className="min-h-11" value={lead} onChange={(e) => setLead(e.target.value)} aria-describedby="rem-lead-h" />
          <p id="rem-lead-h" className="text-xs text-muted-foreground">Used for the notification bell. The Compliance page filters and the email digest are unchanged. Default 30.</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="rem-soon">Maintenance due-soon threshold (days)</Label>
          <Input id="rem-soon" inputMode="numeric" className="min-h-11" value={soon} onChange={(e) => setSoon(e.target.value)} aria-describedby="rem-soon-h" />
          <p id="rem-soon-h" className="text-xs text-muted-foreground">A service counts as due soon when its estimated date is this close. Estimates only. Default 30.</p>
        </div>
        <BusyButton type="submit" className="min-h-11" pending={save.isPending} pendingLabel="Saving…" disabled={q.isLoading}>Save reminders</BusyButton>
      </form>
    </CollapsibleCard>
  );
}

/** M11: org + category defaults (existing editor) and per-vehicle overrides. Admin only. */
export function ServiceIntervalsCard({ organisationId }: { organisationId: string }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["interval-settings", organisationId],
    queryFn: async () => {
      const r = await listIntervalSettingsAction();
      if (!r.ok) throw new Error(r.message);
      return r;
    },
  });
  const vehiclesQ = useQuery({ queryKey: ["interval-vehicles", organisationId], queryFn: () => listVehicles(organisationId) });
  const [vehicleId, setVehicleId] = useState("");
  const vehicles = (vehiclesQ.data ?? []) as Array<{ id: string; name: string | null; registration_number: string | null }>;
  const label = (v: { name: string | null; registration_number: string | null }) => [v.name, v.registration_number].filter(Boolean).join(" · ") || "Vehicle";
  return (
    <CollapsibleCard id="intervals" wide title="Service intervals" summary="Defaults per category, with optional per-vehicle overrides. Forecast figures are estimates.">
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : q.isError ? <p className="text-sm text-destructive">{getErrorMessage(q.error)}</p> : (
        <>
          <section className="space-y-3">
            <h3 className="font-sans text-sm font-semibold">Organisation defaults</h3>
            <IntervalEditor rows={q.data!.intervals} />
          </section>
          <section className="space-y-3">
            <h3 className="font-sans text-sm font-semibold">Per-vehicle overrides</h3>
            <p className="text-xs text-muted-foreground">A vehicle override replaces the default for that category. Leave both blank to use the default.</p>
            <div className="space-y-2">
              <Label htmlFor="ov-vehicle">Vehicle</Label>
              <select id="ov-vehicle" className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
                <option value="">Choose a vehicle</option>
                {vehicles.map((v) => <option key={v.id} value={v.id}>{label(v)}</option>)}
              </select>
            </div>
            {vehicleId ? (
              <ul className="grid gap-3 sm:grid-cols-2">
                {q.data!.intervals.map((c) => {
                  const o = q.data!.overrides.find((x) => x.vehicle_id === vehicleId && x.category_id === c.category_id);
                  return (
                    <OverrideRow
                      key={`${vehicleId}|${c.category_id}|${o?.interval_km ?? ""}|${o?.interval_months ?? ""}`}
                      vehicleId={vehicleId}
                      categoryId={c.category_id}
                      name={c.category_name}
                      defaults={`Default: ${c.interval_km ?? "-"} km / ${c.interval_months ?? "-"} months`}
                      km={o?.interval_km?.toString() ?? ""}
                      months={o?.interval_months?.toString() ?? ""}
                      onSaved={() => qc.invalidateQueries({ queryKey: ["interval-settings", organisationId] })}
                    />
                  );
                })}
              </ul>
            ) : null}
          </section>
        </>
      )}
    </CollapsibleCard>
  );
}

function OverrideRow({ vehicleId, categoryId, name, defaults, km: km0, months: m0, onSaved }: { vehicleId: string; categoryId: string; name: string; defaults: string; km: string; months: string; onSaved: () => void }) {
  const [km, setKm] = useState(km0);
  const [months, setMonths] = useState(m0);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const r = await saveVehicleIntervalAction(vehicleId, categoryId, km, months);
      if (r.ok) { toast.success(km === "" && months === "" ? "Override removed" : "Override saved"); onSaved(); } else toast.error(r.message);
    } catch {
      toast.error("Couldn't save. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="space-y-3 rounded-2xl border bg-card p-4">
      <div>
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs text-muted-foreground">{defaults}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-xs text-muted-foreground">Every (km)<Input inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} placeholder="Use default" /></label>
        <label className="space-y-1 text-xs text-muted-foreground">Every (months)<Input inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} placeholder="Use default" /></label>
      </div>
      <Button variant="outline" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save override"}</Button>
    </li>
  );
}
