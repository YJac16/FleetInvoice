"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { rentalCall } from "@/app/(dashboard)/rental-fleet/actions";
import { ActionForm, Amt, Field, OpenFile, Pill, Section, useRentalAct } from "@/features/rental/components/rental-ui";
import { dateSA, dateTimeSA, daysLabel, inputToIsoDateTime } from "@/features/rental/lib/format";
import { todayInSast } from "@/lib/profitability/engine";
import { VEHICLE_STATUSES, VEHICLE_STATUS_LABELS, renewalBand } from "@/lib/rental/logic";

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function VehiclePanel({ vehicle, profile, cover, named, compliance, impounds, drivers, log }: {
  vehicle: { id: string; discExpires: string | null; permitExpires: string | null };
  profile: R | null; cover: R | null; named: string[]; compliance: R[]; impounds: R[];
  drivers: { value: string; label: string }[]; log: R[];
}) {
  const today = todayInSast();
  const { act, pending } = useRentalAct();
  const [who, setWho] = useState<R[] | null>(null);
  const cof = compliance.find((c) => c.item_key === "cof_roadworthy");
  const band = (d: string | null) => renewalBand(d, today);
  const renew = (label: string, d: string | null) => {
    const b = band(d);
    return (
      <li className="flex flex-wrap items-center gap-2">
        <span>{label}: {d ? dateSA(d) : "not set"}</span>
        {!d ? <Pill tone="bad">Missing</Pill> : b?.band === "expired" ? <Pill tone="bad">Expired</Pill> : b ? <Pill tone={b.band === 7 ? "bad" : "warn"}>{daysLabel(b.daysLeft)}</Pill> : <Pill tone="ok">OK</Pill>}
      </li>
    );
  };
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">
        <Section title="Status">
          <Pill tone={profile?.status === "rented" || profile?.status === "available" ? "ok" : "warn"}>{VEHICLE_STATUS_LABELS[(profile?.status ?? "available") as keyof typeof VEHICLE_STATUS_LABELS]}</Pill>
          <ActionForm fn="rental_set_vehicle_status" fixed={{ p_vehicle: vehicle.id }} submit="Change status" fields={[
            { name: "p_status", label: "Status", type: "select", required: true, defaultValue: profile?.status ?? "available", options: VEHICLE_STATUSES.map((s) => ({ value: s, label: VEHICLE_STATUS_LABELS[s] })) },
            { name: "p_note", label: "Note" },
          ]} />
          <ul className="space-y-1 text-xs text-muted-foreground">{log.map((l) => <li key={l.id}>{dateSA(l.created_at)} · {l.status}{l.note ? ` – ${l.note}` : ""}</li>)}</ul>
        </Section>
        <Section title="Who had the car?">
          <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const at = inputToIsoDateTime(String(new FormData(e.currentTarget).get("at") ?? ""));
            if (!at) return toast.error("Use DD/MM/YYYY HH:MM");
            const r = await rentalCall({ fn: "rental_who_had_vehicle", args: { p_vehicle: vehicle.id, p_at: at } });
            if (!r.ok) return toast.error(r.error);
            setWho((r.data as R[]) ?? []);
          }}>
            <Field label="Date and time (DD/MM/YYYY HH:MM)"><Input name="at" type="text" inputMode="numeric" placeholder="DD/MM/YYYY HH:MM" required /></Field>
            <Button size="sm" type="submit">Look up</Button>
          </form>
          {who ? (who.length ? who.map((w) => <p key={w.agreement_id}>{w.driver_name} (since {dateTimeSA(w.since)})</p>) : <p className="text-muted-foreground">Nobody held the car then.</p>) : null}
        </Section>
        <Section title="Key, tracker & notes (admin only)">
          <ActionForm fn="rental_save_vehicle_profile" fixed={{ p_vehicle: vehicle.id }} submit="Save" fields={[
            { name: "p_key_location", label: "Key location", defaultValue: profile?.key_location ?? "" },
            { name: "p_spare_key_location", label: "Spare key", defaultValue: profile?.spare_key_location ?? "" },
            { name: "p_tracker_provider", label: "Tracker provider", defaultValue: profile?.tracker_provider ?? "" },
            { name: "p_tracker_reference", label: "Tracker reference", defaultValue: profile?.tracker_reference ?? "" },
            { name: "p_tracker_working", label: "Tracker working", type: "checkbox", defaultValue: profile?.tracker_working ?? true },
            { name: "p_notes", label: "Notes", defaultValue: profile?.notes ?? "" },
          ]} />
        </Section>
      </div>
      <div className="min-w-0 space-y-4">
        <Section title="Documents & renewals">
          <ul className="space-y-1">
            {renew("Licence disc", vehicle.discExpires)}
            {renew("E-hailing permit", vehicle.permitExpires)}
            {renew("COF / roadworthy", cof?.present ? cof.expires_on : null)}
          </ul>
          <p className="text-xs text-muted-foreground">Licence disc and permit dates are set on the vehicle record. Alerts at 90, 60, 30 and 7 days.</p>
          <ActionForm fn="rental_save_compliance_item" fixed={{ p_driver: null, p_vehicle: vehicle.id, p_key: "cof_roadworthy" }} submit="Save COF / roadworthy" fields={[
            { name: "p_present", label: "Present", type: "checkbox", defaultValue: cof?.present ?? true },
            { name: "p_expires_on", label: "Expires", type: "date", required: true, defaultValue: cof?.expires_on ?? "" },
            { name: "p_document_path", label: "File", type: "file", folder: "documents" },
            { name: "p_note", label: "Note" },
          ]} />
        </Section>
        <Section title="Insurance cover">
          {cover ? <p className="break-words">{cover.insurer} · {cover.policy_number} · {dateSA(cover.valid_from)} to {dateSA(cover.valid_to)} · {cover.covers_vehicle ? "covers this car" : "does NOT cover this car"} · {named.length} named driver(s) <OpenFile path={cover.document_path} label="policy" /></p> : <p className="text-muted-foreground">No cover recorded. Handover stays blocked.</p>}
          <ActionForm fn="rental_save_insurance" fixed={{ p_id: cover?.id ?? null, p_vehicle: vehicle.id, p_named: named }} submit="Save cover" fields={[
            { name: "p_insurer", label: "Insurer", required: true, defaultValue: cover?.insurer ?? "" },
            { name: "p_policy", label: "Policy number", required: true, defaultValue: cover?.policy_number ?? "" },
            { name: "p_from", label: "Valid from", type: "date", required: true, defaultValue: cover?.valid_from ?? "" },
            { name: "p_to", label: "Valid to", type: "date", required: true, defaultValue: cover?.valid_to ?? "" },
            { name: "p_covers", label: "Confirmed to cover this car", type: "checkbox", defaultValue: cover?.covers_vehicle ?? false },
            { name: "p_document_path", label: "Policy schedule", type: "file", folder: "insurance" },
          ]} />
          <details className="rounded-md border border-border p-2">
            <summary className="cursor-pointer text-xs text-muted-foreground">Name the drivers the policy authorises ({named.length})</summary>
            <p className="pb-2 text-xs text-muted-foreground">Saving replaces the list of named drivers.</p>
            <NamedDrivers cover={cover} vehicleId={vehicle.id} drivers={drivers} named={named} pending={pending} act={act} />
          </details>
        </Section>
        <Section title="Impound">
          {impounds.map((i) => (
            <div key={i.id} className="space-y-2 rounded-md border border-border p-2">
              <p className="break-words text-xs">{dateSA(i.impounded_on)} · {i.place} · fees <Amt v={Number(i.fees)} /> paid by {i.fee_payer} · {i.released_on ? `released ${dateSA(i.released_on)}` : <span className="font-medium text-red-700 dark:text-red-300">still impounded</span>} <OpenFile path={i.release_papers_path} label="release papers" /></p>
              {!i.released_on ? (
                <div className="space-y-1">
                  <p className="text-xs font-medium">Mark released</p>
                  <ActionForm
                    fn="rental_save_impound"
                    ok="Released from impound"
                    fixed={{
                      p_id: i.id, p_vehicle: vehicle.id, p_driver: i.driver_id ?? null, p_place: i.place, p_impounded_on: i.impounded_on,
                      p_fee_payer: i.fee_payer, p_rent_effect: i.rent_effect, p_reduced_rent: i.reduced_rent ?? null,
                    }}
                    submit="Mark released"
                    fields={[
                      { name: "p_released_on", label: "Release date", type: "date", required: true, defaultValue: today },
                      { name: "p_fees", label: "Total impound fees incl. release (R)", type: "number", defaultValue: Number(i.fees) },
                      { name: "p_release_papers_path", label: "Release papers", type: "file", folder: "impound" },
                      { name: "p_notes", label: "Release notes / reference", defaultValue: i.notes ?? "" },
                    ]}
                  />
                </div>
              ) : null}
            </div>
          ))}
          {(() => {
            const form = (
              <ActionForm fn="rental_save_impound" fixed={{ p_id: null, p_vehicle: vehicle.id, p_driver: null, p_reduced_rent: null, p_notes: null }} submit="Record impound" fields={[
                { name: "p_place", label: "Place", required: true },
                { name: "p_impounded_on", label: "Date", type: "date", required: true, defaultValue: today },
                { name: "p_fees", label: "Fees (R)", type: "number" },
                { name: "p_fee_payer", label: "Who pays", type: "select", required: true, defaultValue: "driver", options: [{ value: "driver", label: "Driver" }, { value: "owner", label: "Owner" }] },
                { name: "p_release_papers_path", label: "Release papers", type: "file", folder: "impound" },
                { name: "p_released_on", label: "Released on", type: "date" },
                { name: "p_rent_effect", label: "Rent meanwhile", type: "select", required: true, defaultValue: "continues", options: [{ value: "continues", label: "Continues" }, { value: "reduced", label: "Reduced" }, { value: "stops", label: "Stops" }] },
              ]} />
            );
            return impounds.some((i) => !i.released_on) ? (
              <details className="rounded-md border border-border p-2">
                <summary className="cursor-pointer text-xs text-muted-foreground">Record a new impound</summary>
                <div className="pt-2">{form}</div>
              </details>
            ) : form;
          })()}
        </Section>
      </div>
    </div>
  );
}

function NamedDrivers({ cover, vehicleId, drivers, named, pending, act }: {
  cover: R | null; vehicleId: string; drivers: { value: string; label: string }[]; named: string[]; pending: boolean;
  act: (fn: string, args: Record<string, unknown>, ok?: string) => void;
}) {
  const [sel, setSel] = useState<string[]>(named);
  if (!cover) return <p className="text-xs text-muted-foreground">Save the cover first.</p>;
  return (
    <div className="space-y-2">
      {drivers.map((d) => (
        <label key={d.value} className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={sel.includes(d.value)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, d.value] : s.filter((x) => x !== d.value)))} />
          {d.label}
        </label>
      ))}
      <Button size="sm" disabled={pending} onClick={() => act("rental_save_insurance", {
        p_id: cover.id, p_vehicle: vehicleId, p_insurer: cover.insurer, p_policy: cover.policy_number, p_from: cover.valid_from, p_to: cover.valid_to,
        p_covers: cover.covers_vehicle, p_document_path: cover.document_path, p_named: sel,
      }, "Named drivers saved")}>Save named drivers</Button>
    </div>
  );
}
