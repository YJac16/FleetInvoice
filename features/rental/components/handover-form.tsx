"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uploadRentalFile } from "@/app/(dashboard)/rental-fleet/actions";
import { compressImage } from "@/features/incidents/lib/image-compress";
import { Field, NativeSelect, useRentalAct } from "@/features/rental/components/rental-ui";

const ANGLES = [
  ["dash_odometer", "Dash / odometer (engine on)"],
  ["front_left", "Front left corner"],
  ["front_right", "Front right corner"],
  ["rear_left", "Rear left corner"],
  ["rear_right", "Rear right corner"],
  ["damage", "Damage (optional)"],
] as const;

/** Handover or return: time-stamped photos, odometer, fuel, inventory, tracker, both sign-offs. The server enforces the gate. */
export function HandoverForm({ agreementId, driverId, kind }: { agreementId: string; driverId: string; kind: "handover" | "return" }) {
  const { act, pending } = useRentalAct();
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setBusy(true);
    try {
      const photos: { angle: string; path: string; taken_at: string }[] = [];
      for (const [angle] of ANGLES) {
        const f = fd.get(angle);
        if (f instanceof File && f.size > 0) {
          const up = new FormData();
          up.set("file", await compressImage(f));
          up.set("folder", `handovers`);
          const r = await uploadRentalFile(up);
          if (!r.ok) { toast.error(r.error); return; }
          photos.push({ angle, path: r.data!.path, taken_at: new Date().toISOString() });
        }
      }
      const officeReason = String(fd.get("office_reason") ?? "").trim();
      act("rental_record_handover", {
        p_agreement: agreementId, p_driver: driverId, p_kind: kind, p_occurred_at: new Date().toISOString(),
        p_odometer: Number(fd.get("odometer")), p_fuel: String(fd.get("fuel")),
        p_spare_wheel: fd.get("spare_wheel") === "on", p_jack: fd.get("jack") === "on", p_tools: fd.get("tools") === "on",
        p_keys: Number(fd.get("keys") || 0), p_tracker_working: fd.get("tracker") === "on",
        p_damage_notes: String(fd.get("damage_notes") ?? "") || null,
        p_driver_signed: fd.get("driver_signed") === "on", p_office_reason: officeReason || null,
        p_is_final: true, p_photos: photos,
      }, kind === "handover" ? "Handover recorded" : "Return recorded", () => form.reset());
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid min-w-0 gap-2 sm:grid-cols-2">
      {ANGLES.map(([k, label]) => (
        <Field key={k} label={label}><Input name={k} type="file" accept="image/*" capture="environment" /></Field>
      ))}
      <Field label="Odometer (km) *"><Input name="odometer" type="number" min={0} required /></Field>
      <Field label="Fuel level *">
        <NativeSelect name="fuel" required defaultValue="half">
          {["empty", "quarter", "half", "three_quarter", "full"].map((x) => <option key={x} value={x}>{x.replace("_", " ")}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Keys handed over"><Input name="keys" type="number" min={0} defaultValue={2} /></Field>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground sm:col-span-2">
        {[["spare_wheel", "Spare wheel"], ["jack", "Jack"], ["tools", "Tools"], ["tracker", "Tracker working"], ["driver_signed", "Driver signed off"]].map(([n, l]) => (
          <label key={n} className="flex items-center gap-1"><input type="checkbox" name={n} className="size-4" />{l}</label>
        ))}
      </div>
      <Field label="Damage notes"><Input name="damage_notes" /></Field>
      <Field label="If the driver will not sign: office reason"><Input name="office_reason" /></Field>
      <div className="sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending || busy}>{pending || busy ? "Working…" : kind === "handover" ? "Record handover (office signs)" : "Record return (office signs)"}</Button>
      </div>
    </form>
  );
}
