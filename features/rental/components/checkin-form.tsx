"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { compressImage } from "@/features/incidents/lib/image-compress";
import { zar } from "@/features/rental/lib/format";
import { CHECKIN_ISSUES, CHECKIN_ISSUE_LABELS, isAllOk, setAllOk, toggleIssue, type CheckinIssue } from "@/lib/rental/logic";
import type { CheckinInfo, DriverView } from "@/lib/rental/public";

const z = zar;

const ERRORS: Record<string, string> = {
  odometer_required: "Please enter the odometer reading.",
  photos_required: "The dash photo and your selfie are needed.",
  damage_photo_required: "Please add a photo of the new damage.",
  invalid_photo: "One of the photos could not be used. Try again.",
};

function Photo({ name, label, required, hint, capture }: { name: string; label: string; required?: boolean; hint?: string; capture?: "user" | "environment" }) {
  const [done, setDone] = useState(false);
  return (
    <label className="block space-y-1 rounded-lg border border-border p-3">
      <span className="text-sm font-medium">{label}{required ? " *" : ""}</span>
      {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      <Input name={name} type="file" accept="image/*" capture={capture} required={required} onChange={(e) => setDone(Boolean(e.target.files?.length))} />
      {done ? <span className="text-xs text-emerald-700 dark:text-emerald-300">Photo added</span> : null}
    </label>
  );
}

/** 60-second weekly check-in. Photos are compressed on the phone before upload. */
export function CheckinForm({ token, info }: { token: string; info: Extract<CheckinInfo, { status: "ok" }> }) {
  const [issues, setIssues] = useState<CheckinIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const view: DriverView = info.view;
  const allOk = isAllOk(issues);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const src = new FormData(e.currentTarget);
      const body = new FormData();
      for (const k of ["odometer", "notes", "payment_amount", "payment_reference"]) body.set(k, String(src.get(k) ?? ""));
      for (const i of issues) body.append("issues", i);
      for (const k of ["dash_odometer", "selfie", "exterior", "damage", "payment_proof"]) {
        const f = src.get(k);
        if (f instanceof File && f.size > 0) body.set(k, await compressImage(f));
      }
      const res = await fetch(`/check-in/${token}/submit`, { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as { status?: string; error?: string };
      if (res.ok && json.status === "ok") setDone(true);
      else if (json.status === "locked") setDone(true);
      else if (json.status === "bad_request") setError(ERRORS[json.error ?? ""] ?? "Please check the form and try again.");
      else setError("This link is not available any more. Please ask the office for a new one.");
    } catch {
      setError("No connection. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-xl border border-border bg-card p-5">
        <h1 className="text-lg font-semibold">Thanks, {info.first_name}. Check-in received.</h1>
        <p className="mt-1 text-sm text-muted-foreground">The office has your photos and reading. This link is now locked.</p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4">
        <h1 className="text-lg font-semibold">Hi {info.first_name}, weekly check-in</h1>
        <p className="text-sm text-muted-foreground">{info.vehicle_name}{info.vehicle_registration ? ` · ${info.vehicle_registration}` : ""} · takes about a minute</p>
      </div>

      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <Photo name="dash_odometer" label="Dash photo, engine on" hint="Show the odometer and any warning lights." required capture="environment" />
        <Photo name="selfie" label="Selfie next to or inside the car" required capture="user" />
        <label className="block space-y-1 text-sm font-medium">Odometer (km) *
          <Input name="odometer" type="number" inputMode="numeric" min={0} required />
        </label>
      </div>

      <div className="space-y-2 rounded-xl border border-border bg-card p-4">
        <p className="text-sm font-medium">How is the car?</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={allOk} onChange={() => setIssues(setAllOk())} /> All OK
        </label>
        {CHECKIN_ISSUES.map((i) => (
          <label key={i} className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={issues.includes(i)} onChange={(e) => setIssues((s) => toggleIssue(s, i, e.target.checked))} />
            {CHECKIN_ISSUE_LABELS[i]}
          </label>
        ))}
        {issues.includes("new_damage") ? <Photo name="damage" label="Photo of the new damage" required capture="environment" /> : <Photo name="exterior" label="Exterior photo (optional)" capture="environment" />}
        <Input name="notes" placeholder="Anything else? (optional)" maxLength={1000} />
      </div>

      <div className="space-y-2 rounded-xl border border-border bg-card p-4">
        <p className="text-sm font-medium">Your account</p>
        <p className="text-sm">Balance: <strong className="whitespace-nowrap tabular-nums">{z(view.balance)}</strong>{view.overdue_total > 0 ? <span className="whitespace-nowrap tabular-nums text-red-700 dark:text-red-300"> · overdue {z(view.overdue_total)}</span> : null}</p>
        <p className="text-xs text-muted-foreground">Weekly rent <span className="whitespace-nowrap tabular-nums">{z(view.weekly_rent)}</span> · deposit held <span className="whitespace-nowrap tabular-nums">{z(view.deposit_held)}</span></p>
        <details>
          <summary className="cursor-pointer text-sm text-primary">I paid (optional proof)</summary>
          <div className="mt-2 space-y-2">
            <Input name="payment_amount" type="number" inputMode="decimal" step="0.01" min={0} placeholder="Amount paid (R)" />
            <Input name="payment_reference" placeholder="Reference" maxLength={80} />
            <Photo name="payment_proof" label="Proof of payment" />
            <p className="text-xs text-muted-foreground">Counts only once the office confirms it.</p>
          </div>
        </details>
      </div>

      {error ? <p role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
      <Button type="submit" className="w-full" size="lg" disabled={busy}>{busy ? "Sending…" : "Send check-in"}</Button>
    </form>
  );
}
