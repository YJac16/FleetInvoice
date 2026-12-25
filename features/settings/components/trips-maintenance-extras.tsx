"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { setSupplierPreferredAction } from "@/features/maintenance/actions";
import { FlagRow } from "@/features/settings/components/drivers-vehicles-extras";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import { cleanName, isDuplicateName } from "@/features/settings/lib/custom-fields";
import {
  TRIP_FIELD_LABELS,
  TRIP_FIELD_OPTIONS,
  previewTripNumber,
  validateTripNumberFormat,
  type TripFieldKey,
} from "@/features/settings/lib/trip-rules";
import { patchOrgCompany } from "@/services/org-company.service";
import { addServiceType, getTripRulesState, getWorkshopsState, updateServiceType } from "@/services/org-extras.service";
import { getErrorMessage } from "@/utils/errors";

/** Settings > Organisation > Trip rules (N6). Off by default; nothing is enforced and no trip is ever changed. */
export function TripRulesCard({ organisationId }: { organisationId: string }) {
  const qc = useQueryClient();
  const { isPlatformOwner, activeRole } = useOrg();
  const key = ["trip-rules-state", organisationId];
  const q = useQuery({ queryKey: key, queryFn: () => getTripRulesState(organisationId), retry: false });
  const flagOn = q.data?.flagOn === true;
  const required = q.data?.required ?? [];
  const canEdit = flagOn && (activeRole === "organisation_admin" || isPlatformOwner);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: key });
    await qc.invalidateQueries({ queryKey: ["trip-rules"] });
  };
  const onError = (e: unknown) => toast.error(getErrorMessage(e));

  const flag = useMutation({
    mutationFn: (on: boolean) => patchOrgCompany(organisationId, { feature_trip_rules: on }),
    onSuccess: async () => {
      await refresh();
      toast.success("Trip rules setting saved");
    },
    onError,
  });
  const fields = useMutation({
    mutationFn: (next: TripFieldKey[]) => patchOrgCompany(organisationId, { trip_required_fields: next }),
    onSuccess: async () => {
      await refresh();
      toast.success("Required trip fields saved");
    },
    onError,
  });

  const [format, setFormat] = useState("");
  useEffect(() => {
    if (q.isSuccess) setFormat(q.data?.format ?? "");
  }, [q.isSuccess, q.data]);
  const checked = validateTripNumberFormat(format);
  const saveFormat = useMutation({
    mutationFn: async () => {
      if (!checked.ok) throw new Error(checked.message);
      await patchOrgCompany(organisationId, { trip_number_format: checked.value });
    },
    onSuccess: async () => {
      await refresh();
      toast.success("Trip number format saved");
    },
    onError,
  });

  return (
    <CollapsibleCard
      id="trip-rules"
      wide
      title="Trip rules"
      summary={q.isLoading ? "Loading…" : flagOn ? `On: ${required.length} required ${required.length === 1 ? "field" : "fields"}.` : "Off: trip entry is unchanged."}
    >
      <FlagRow
        id="trip-rules"
        title="Required fields on trips"
        flagOn={flagOn}
        loading={q.isLoading}
        pending={flag.isPending}
        offText="Off. Nothing below is enforced."
        onChange={(on) => flag.mutate(on)}
      />
      {!flagOn && !q.isLoading ? <p className="text-xs text-muted-foreground" data-testid="trip-rules-disabled-note">Switched off, so everything below is locked. Turn the setting on first.</p> : null}
      <p className="text-sm text-muted-foreground">
        When on, the office dialogs for creating or editing a trip will not save until these are filled in. Trips already saved are never changed.
      </p>
      <ul className="divide-y rounded-xl border" data-testid="trip-fields-list">
        {TRIP_FIELD_OPTIONS.map((k) => (
          <li key={k} className="flex min-h-14 items-center justify-between gap-3 px-3 py-2">
            <span id={`tf-${k}`} className="min-w-0 text-sm font-medium">{TRIP_FIELD_LABELS[k]}</span>
            <Switch
              checked={required.includes(k)}
              disabled={!canEdit || fields.isPending}
              aria-labelledby={`tf-${k}`}
              onCheckedChange={(on) => fields.mutate(TRIP_FIELD_OPTIONS.filter((x) => (x === k ? on : required.includes(x))))}
            />
          </li>
        ))}
      </ul>

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          saveFormat.mutate();
        }}
      >
        <label className="block space-y-1 text-xs text-muted-foreground">
          Trip number format
          <Input className="min-h-11" value={format} maxLength={40} disabled={!canEdit} onChange={(e) => setFormat(e.target.value)} placeholder="TRP-{YYYY}-{SEQ:5}" aria-describedby="tnf-h" />
        </label>
        <p id="tnf-h" className="text-xs text-muted-foreground" data-testid="trip-format-hint">
          {!checked.ok ? checked.message : checked.value ? `Example: ${previewTripNumber(checked.value, new Date(), 42)}` : "Blank means no format. Tokens: {YYYY} {YY} {MM} {SEQ} {SEQ:5}."}
        </p>
        <p className="text-xs text-muted-foreground">The format is stored for when trip numbers are assigned. Existing trips are never renumbered.</p>
        <Button type="submit" className="min-h-11 w-full sm:w-auto" disabled={!canEdit || !checked.ok || saveFormat.isPending}>Save format</Button>
      </form>
    </CollapsibleCard>
  );
}

/** Settings > Organisation > Service types and preferred workshops (N7). Off by default. */
export function WorkshopsCard({ organisationId }: { organisationId: string }) {
  const qc = useQueryClient();
  const { isPlatformOwner, activeRole } = useOrg();
  const key = ["workshops-state", organisationId];
  const q = useQuery({ queryKey: key, queryFn: () => getWorkshopsState(organisationId), retry: false });
  const flagOn = q.data?.flagOn === true;
  const types = q.data?.serviceTypes ?? [];
  const suppliers = q.data?.suppliers ?? [];
  const canEdit = flagOn && (activeRole === "organisation_admin" || isPlatformOwner);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: key });
  };
  const onError = (e: unknown) => toast.error(getErrorMessage(e));

  const flag = useMutation({
    mutationFn: (on: boolean) => patchOrgCompany(organisationId, { feature_preferred_workshops: on }),
    onSuccess: async () => {
      await refresh();
      toast.success("Workshops setting saved");
    },
    onError,
  });

  const [name, setName] = useState("");
  const add = useMutation({
    mutationFn: async () => {
      const n = cleanName(name, "Service type");
      if (!n.ok) throw new Error(n.message);
      if (isDuplicateName(types.map((t) => t.name), n.value)) throw new Error("That service type already exists.");
      await addServiceType(organisationId, n.value, types.reduce((m, t) => Math.max(m, t.sort_order), 0) + 10);
    },
    onSuccess: async () => {
      setName("");
      await refresh();
      toast.success("Service type added");
    },
    onError,
  });
  const toggleType = useMutation({
    mutationFn: (v: { id: string; active: boolean }) => updateServiceType(organisationId, v.id, { active: v.active }),
    onSuccess: refresh,
    onError,
  });
  const prefer = useMutation({
    mutationFn: async (v: { id: string; preferred: boolean }) => {
      const r = await setSupplierPreferredAction(v.id, v.preferred);
      if (!r.ok) throw new Error(r.message);
    },
    onSuccess: refresh,
    onError,
  });

  return (
    <CollapsibleCard
      id="workshops"
      wide
      title="Service types and preferred workshops"
      summary={q.isLoading ? "Loading…" : flagOn ? `On: ${types.filter((t) => t.active).length} service types, ${suppliers.filter((s) => s.preferred).length} preferred.` : "Off: maintenance is unchanged."}
    >
      <FlagRow
        id="workshops"
        title="Service types and preferred workshops"
        flagOn={flagOn}
        loading={q.isLoading}
        pending={flag.isPending}
        offText="Off. Bills and suppliers look the same as before."
        onChange={(on) => flag.mutate(on)}
      />
      {!flagOn && !q.isLoading ? <p className="text-xs text-muted-foreground" data-testid="workshops-disabled-note">Switched off, so everything below is locked. Turn the setting on first.</p> : null}

      <section aria-labelledby="st-h" className="space-y-3">
        <h3 id="st-h" className="font-sans text-sm font-semibold">Service types</h3>
        <p className="text-sm text-muted-foreground">Shown as tap-to-add chips on a new workshop bill, to build the notes.</p>
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <label className="min-w-0 flex-1 space-y-1 text-xs text-muted-foreground">
            New service type
            <Input className="min-h-11" value={name} maxLength={60} disabled={!canEdit} onChange={(e) => setName(e.target.value)} placeholder="e.g. Oil and filter" />
          </label>
          <Button type="submit" className="min-h-11 sm:self-end" disabled={!canEdit || add.isPending}>Add service type</Button>
        </form>
        {types.length === 0 ? (
          <p className="text-sm text-muted-foreground">No service types yet.</p>
        ) : (
          <ul className="divide-y rounded-xl border" data-testid="service-type-list">
            {types.map((t) => (
              <li key={t.id} className="flex min-h-12 items-center justify-between gap-3 px-3 py-2">
                <span id={`stype-${t.id}`} className={`min-w-0 break-words text-sm ${t.active ? "" : "text-muted-foreground line-through"}`}>{t.name}</span>
                <Switch checked={t.active} disabled={!canEdit || toggleType.isPending} aria-labelledby={`stype-${t.id}`} onCheckedChange={(active) => toggleType.mutate({ id: t.id, active })} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="pw-h" className="space-y-3">
        <h3 id="pw-h" className="font-sans text-sm font-semibold">Preferred workshops</h3>
        <p className="text-sm text-muted-foreground">Preferred suppliers are listed first, with a star, when you pick a supplier on a bill.</p>
        {suppliers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No suppliers yet. Add them under Maintenance.</p>
        ) : (
          <ul className="divide-y rounded-xl border" data-testid="preferred-list">
            {suppliers.map((s) => (
              <li key={s.id} className="flex min-h-12 items-center justify-between gap-3 px-3 py-2">
                <span id={`sup-${s.id}`} className="min-w-0 break-words text-sm">{s.name}{s.active ? "" : " (inactive)"}</span>
                <Switch checked={s.preferred} disabled={!canEdit || prefer.isPending} aria-labelledby={`sup-${s.id}`} onCheckedChange={(preferred) => prefer.mutate({ id: s.id, preferred })} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </CollapsibleCard>
  );
}
