"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { IsoDateInput } from "@/components/shared/sast-date-input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Field, TextInput } from "@/features/incidents/components/incident-form-parts";
import { STATUS_LABELS } from "@/features/incidents/lib/form";
import {
  CLAIM_OUTCOMES,
  downtime,
  moneyInputText,
  NO_CLAIM_STEP,
  parseZarInput,
  STATUS_FLOW,
  stepState,
  validateOffRoad,
} from "@/features/incidents/lib/followup";
import type { IncidentAccess } from "@/lib/incidents/access";
import { sastDate } from "@/lib/incidents/deadline";
import type { ClaimOutcome, Incident, IncidentFinancials, IncidentQuote, IncidentStatus } from "@/lib/incidents/types";
import { formatZarAmount } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  addIncidentEvent,
  addIncidentQuote,
  deleteIncidentQuote,
  getIncidentFinancials,
  listIncidentQuotes,
  listIncidentSuppliers,
  listVehicleWorkshopBills,
  saveIncidentFinancials,
  signIncidentQuoteUrl,
  updateIncident,
  updateIncidentQuote,
  uploadIncidentQuoteFile,
} from "@/services/incidents.service";
import { getErrorMessage } from "@/utils/errors";

const SELECT = "min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type P = { organisationId: string; incident: Incident; access: IncidentAccess };

function Card({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-5" data-testid={testId}>
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function useInvalidate(incidentId: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["incident-followup", incidentId] }),
      qc.invalidateQueries({ queryKey: ["incident-office-detail"] }),
      qc.invalidateQueries({ queryKey: ["incidents-office"] }),
    ]);
}

export function useFinancials({ organisationId, incident, access }: P) {
  return useQuery({
    queryKey: ["incident-followup", incident.id, "financials"],
    queryFn: () => getIncidentFinancials(organisationId, incident.id, access),
  });
}

/* ------------------------------ status stepper ------------------------------ */

export function StatusStepper({ organisationId, incident, access }: P) {
  const refresh = useInvalidate(incident.id);
  const [target, setTarget] = useState<IncidentStatus | "">("");
  const steps = [...STATUS_FLOW, NO_CLAIM_STEP];
  const update = useMutation({
    mutationFn: async (to: IncidentStatus) => {
      await updateIncident(organisationId, incident.id, { status: to });
      // Status names only. Never a rand amount in the timeline.
      await addIncidentEvent(organisationId, incident.id, "status_changed", { fromStatus: incident.status, toStatus: to });
    },
    onSuccess: async () => {
      setTarget("");
      await refresh();
      toast.success("Status updated");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  void access;
  return (
    <Card title="Status" testId="status-stepper">
      <ol className="flex flex-wrap gap-2" aria-label="Claim workflow">
        {steps.map((s) => {
          const st = s.status === "no_claim" ? (incident.status === "no_claim" ? "current" : "todo") : stepState(incident.status, s.status);
          return (
            <li
              key={s.status}
              aria-current={st === "current" ? "step" : undefined}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-medium",
                st === "current" && "border-primary bg-primary text-primary-foreground",
                st === "done" && "border-emerald-600/50 bg-emerald-600/15",
                st === "todo" && "text-muted-foreground"
              )}
            >
              {s.label}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field label="Move to" htmlFor="fu-status">
          <select id="fu-status" className={SELECT} value={target} onChange={(e) => setTarget(e.target.value as IncidentStatus | "")}>
            <option value="">Choose a status</option>
            {steps
              .filter((s) => s.status !== incident.status)
              .map((s) => (
                <option key={s.status} value={s.status}>
                  {STATUS_LABELS[s.status]}
                </option>
              ))}
          </select>
        </Field>
        <Button type="button" className="min-h-11" disabled={!target || update.isPending} onClick={() => target && update.mutate(target)}>
          Update status
        </Button>
      </div>
    </Card>
  );
}

/* ------------------------------ insurance & claim ------------------------------ */

type FinForm = {
  insurer_name: string; policy_number: string; claim_number: string; claim_lodged_at: string; claim_outcome: ClaimOutcome | "";
  excess_amount: string; excess_paid: boolean; excess_paid_at: string; claim_amount: string; settlement_amount: string; third_party_recovery_amount: string;
  assessor_name: string; assessment_date: string; repair_approved_at: string; notes: string;
};

function finForm(f: IncidentFinancials | null | undefined): FinForm {
  return {
    insurer_name: f?.insurer_name ?? "", policy_number: f?.policy_number ?? "", claim_number: f?.claim_number ?? "",
    claim_lodged_at: f?.claim_lodged_at ?? "", claim_outcome: f?.claim_outcome ?? "",
    excess_amount: moneyInputText(f?.excess_amount), excess_paid: f?.excess_paid ?? false, excess_paid_at: f?.excess_paid_at ?? "",
    claim_amount: moneyInputText(f?.claim_amount), settlement_amount: moneyInputText(f?.settlement_amount),
    third_party_recovery_amount: moneyInputText(f?.third_party_recovery_amount),
    assessor_name: f?.assessor_name ?? "", assessment_date: f?.assessment_date ?? "", repair_approved_at: f?.repair_approved_at ?? "", notes: f?.notes ?? "",
  };
}

const MONEY_FIELDS = [
  ["excess_amount", "Excess amount"],
  ["claim_amount", "Claim amount"],
  ["settlement_amount", "Settlement amount"],
  ["third_party_recovery_amount", "Third-party recovery"],
] as const;

export function ClaimCard(props: P) {
  const { organisationId, incident, access } = props;
  const fin = useFinancials(props);
  if (fin.isLoading) return <Card title="Insurance and claim"><p className="text-sm text-muted-foreground">Loading…</p></Card>;
  return <ClaimForm key={fin.dataUpdatedAt} organisationId={organisationId} incident={incident} access={access} initial={fin.data ?? null} />;
}

function ClaimForm({ organisationId, incident, access, initial }: P & { initial: IncidentFinancials | null }) {
  const refresh = useInvalidate(incident.id);
  const [f, setF] = useState<FinForm>(() => finForm(initial));
  const [errors, setErrors] = useState<string[]>([]);
  const set = <K extends keyof FinForm>(k: K, v: FinForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: async () => {
      const amounts: Record<string, number | null> = {};
      const bad: string[] = [];
      for (const [k, label] of MONEY_FIELDS) {
        const n = parseZarInput(f[k]);
        if (Number.isNaN(n)) bad.push(`${label} is not a valid amount.`);
        amounts[k] = n;
      }
      if (bad.length) {
        setErrors(bad);
        throw new Error("validation");
      }
      setErrors([]);
      const n = (s: string) => (s.trim() ? s.trim() : null);
      await saveIncidentFinancials(
        organisationId,
        incident.id,
        {
          insurer_name: n(f.insurer_name), policy_number: n(f.policy_number), claim_number: n(f.claim_number),
          claim_lodged_at: f.claim_lodged_at || null, claim_outcome: f.claim_outcome || null,
          excess_amount: amounts.excess_amount, excess_paid: f.excess_paid, excess_paid_at: f.excess_paid ? f.excess_paid_at || null : null,
          claim_amount: amounts.claim_amount, settlement_amount: amounts.settlement_amount, third_party_recovery_amount: amounts.third_party_recovery_amount,
          assessor_name: n(f.assessor_name), assessment_date: f.assessment_date || null, repair_approved_at: f.repair_approved_at || null, notes: n(f.notes),
        },
        access
      );
      await addIncidentEvent(organisationId, incident.id, "claim_updated", { note: "Claim details updated" });
    },
    onSuccess: async () => {
      await refresh();
      toast.success("Claim details saved");
    },
    onError: (e) => {
      if (!(e instanceof Error && e.message === "validation")) toast.error(getErrorMessage(e));
    },
  });
  const summary = MONEY_FIELDS.map(([k, label]) => ({ label, value: initial?.[k] ?? null })).filter((r) => r.value !== null);
  return (
    <Card title="Insurance and claim" testId="claim-card">
      {summary.length ? (
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-4" data-testid="claim-summary">
          {summary.map((r) => (
            <div key={r.label}>
              <dt className="text-xs text-muted-foreground">{r.label}</dt>
              <dd className="font-medium tabular-nums">{formatZarAmount(r.value as number)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput id="fu-insurer" label="Insurer" value={f.insurer_name} onChange={(v) => set("insurer_name", v)} />
          <TextInput id="fu-policy" label="Policy number" value={f.policy_number} onChange={(v) => set("policy_number", v)} />
          <TextInput id="fu-claim-no" label="Claim number" value={f.claim_number} onChange={(v) => set("claim_number", v)} />
          <Field label="Date lodged" htmlFor="fu-lodged">
            <IsoDateInput id="fu-lodged" label="Date lodged" value={f.claim_lodged_at} onChange={(v) => set("claim_lodged_at", v)} />
          </Field>
          <Field label="Claim outcome" htmlFor="fu-outcome">
            <select id="fu-outcome" className={SELECT} value={f.claim_outcome} onChange={(e) => set("claim_outcome", e.target.value as ClaimOutcome | "")}>
              <option value="">Not set</option>
              {CLAIM_OUTCOMES.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {MONEY_FIELDS.map(([k, label]) => (
            <TextInput key={k} id={`fu-${k}`} label={`${label} (R)`} value={f[k]} onChange={(v) => set(k, v)} inputMode="numeric" placeholder="0.00" />
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5" checked={f.excess_paid} onChange={(e) => set("excess_paid", e.target.checked)} />
            Excess paid
          </label>
          {f.excess_paid ? (
            <Field label="Excess paid on" htmlFor="fu-excess-date">
              <IsoDateInput id="fu-excess-date" label="Excess paid on" value={f.excess_paid_at} onChange={(v) => set("excess_paid_at", v)} />
            </Field>
          ) : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput id="fu-assessor" label="Assessor" value={f.assessor_name} onChange={(v) => set("assessor_name", v)} />
          <Field label="Assessment date" htmlFor="fu-assess-date">
            <IsoDateInput id="fu-assess-date" label="Assessment date" value={f.assessment_date} onChange={(v) => set("assessment_date", v)} />
          </Field>
          <Field label="Repair approved" htmlFor="fu-approved">
            <IsoDateInput id="fu-approved" label="Repair approved date" value={f.repair_approved_at} onChange={(v) => set("repair_approved_at", v)} />
          </Field>
        </div>
        <Field label="Internal notes" htmlFor="fu-notes">
          <Textarea id="fu-notes" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        {errors.length ? (
          <ul role="alert" className="space-y-1 text-sm text-destructive">
            {errors.map((m) => <li key={m}>{m}</li>)}
          </ul>
        ) : null}
        <Button type="submit" className="min-h-11" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save claim details"}
        </Button>
      </form>
    </Card>
  );
}

/* --------------------------------- quotes --------------------------------- */

export function QuotesCard({ organisationId, incident, access }: P) {
  const refresh = useInvalidate(incident.id);
  const quotesQ = useQuery({ queryKey: ["incident-followup", incident.id, "quotes"], queryFn: () => listIncidentQuotes(organisationId, incident.id, access) });
  const suppliersQ = useQuery({ queryKey: ["incident-followup", incident.id, "suppliers"], queryFn: () => listIncidentSuppliers(organisationId, access) });
  const [supplierId, setSupplierId] = useState("");
  const [name, setName] = useState("");
  const [ref, setRef] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const suppliers = suppliersQ.data ?? [];

  const add = useMutation({
    mutationFn: async () => {
      const n = parseZarInput(amount);
      const workshop = supplierId ? (suppliers.find((s) => s.id === supplierId)?.name ?? name) : name;
      if (!workshop.trim()) throw new Error("Choose or type the workshop.");
      if (n === null || Number.isNaN(n)) throw new Error("Enter the quote amount.");
      const path = file ? await uploadIncidentQuoteFile(organisationId, file, access) : null;
      await addIncidentQuote(organisationId, incident.id, {
        workshop_name: workshop.trim(), supplier_id: supplierId || null, quote_reference: ref.trim() || null, amount_incl: n,
        quote_date: date || null, attachment_path: path, notes: notes.trim() || null,
      }, access);
    },
    onSuccess: async () => {
      setSupplierId(""); setName(""); setRef(""); setAmount(""); setDate(""); setNotes(""); setFile(null); setError(null);
      await refresh();
    },
    onError: (e) => setError(getErrorMessage(e)),
  });
  const choose = useMutation({
    mutationFn: async (q: IncidentQuote) => {
      for (const o of (quotesQ.data ?? []).filter((x) => x.is_chosen && x.id !== q.id)) await updateIncidentQuote(organisationId, o.id, { is_chosen: false }, access);
      await updateIncidentQuote(organisationId, q.id, { is_chosen: true }, access);
      if (q.supplier_id) await saveIncidentFinancials(organisationId, incident.id, { chosen_supplier_id: q.supplier_id }, access);
    },
    onSuccess: () => refresh(),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteIncidentQuote(organisationId, id, access),
    onSuccess: () => refresh(),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  async function openAttachment(path: string) {
    try {
      window.open(await signIncidentQuoteUrl(path, access), "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error(getErrorMessage(e));
    }
  }
  const quotes = quotesQ.data ?? [];
  return (
    <Card title="Repair quotes" testId="quotes-card">
      {quotes.length === 0 ? <p className="text-sm text-muted-foreground">No quotes yet.</p> : null}
      <ul className="space-y-3">
        {quotes.map((q) => (
          <li key={q.id} className="space-y-2 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">
                  {q.workshop_name}{" "}
                  {q.is_chosen ? <span className="ml-1 rounded-full bg-emerald-600/20 px-2 py-0.5 text-xs" data-testid="chosen-badge">Chosen</span> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[q.quote_reference, q.quote_date ? q.quote_date.split("-").reverse().join("/") : null].filter(Boolean).join(" · ") || "No reference"}
                </p>
              </div>
              <p className="font-semibold tabular-nums">{formatZarAmount(q.amount_incl)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {q.attachment_path ? (
                <Button type="button" variant="outline" className="min-h-11" onClick={() => void openAttachment(q.attachment_path!)}>View attachment</Button>
              ) : null}
              {!q.is_chosen ? (
                <Button type="button" variant="outline" className="min-h-11" disabled={choose.isPending} onClick={() => choose.mutate(q)}>Mark as chosen</Button>
              ) : null}
              <Button type="button" variant="ghost" className="min-h-11" aria-label={`Remove quote from ${q.workshop_name}`} onClick={() => remove.mutate(q.id)}>Remove</Button>
            </div>
          </li>
        ))}
      </ul>
      <form
        className="space-y-3 rounded-lg border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <h4 className="text-sm font-semibold">Add a quote</h4>
        <Field label="Workshop (existing supplier)" htmlFor="q-supplier">
          <select id="q-supplier" className={SELECT} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Type a workshop name instead</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        {!supplierId ? <TextInput id="q-name" label="Workshop name" value={name} onChange={setName} /> : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput id="q-ref" label="Quote reference" value={ref} onChange={setRef} />
          <TextInput id="q-amount" label="Amount incl. VAT (R)" value={amount} onChange={setAmount} inputMode="numeric" placeholder="0.00" />
          <Field label="Quote date" htmlFor="q-date">
            <IsoDateInput id="q-date" label="Quote date" value={date} onChange={setDate} />
          </Field>
        </div>
        <Field label="Attachment (PDF or image, optional)" htmlFor="q-file">
          <input id="q-file" type="file" accept="application/pdf,image/*" className="block min-h-11 w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Notes" htmlFor="q-notes">
          <Textarea id="q-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <Button type="submit" className="min-h-11" disabled={add.isPending}>{add.isPending ? "Saving…" : "Add quote"}</Button>
      </form>
    </Card>
  );
}

/* ------------------------- workshop and maintenance link ------------------------- */

export function WorkshopCard(props: P) {
  const { organisationId, incident, access } = props;
  const refresh = useInvalidate(incident.id);
  const fin = useFinancials(props);
  const suppliersQ = useQuery({ queryKey: ["incident-followup", incident.id, "suppliers"], queryFn: () => listIncidentSuppliers(organisationId, access) });
  const billsQ = useQuery({ queryKey: ["incident-followup", incident.id, "bills"], queryFn: () => listVehicleWorkshopBills(organisationId, incident.vehicle_id, access) });
  const save = useMutation({
    mutationFn: (patch: { chosen_supplier_id?: string | null; workshop_bill_id?: string | null }) => saveIncidentFinancials(organisationId, incident.id, patch, access),
    onSuccess: () => refresh(),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const bills = billsQ.data ?? [];
  return (
    <Card title="Workshop and maintenance" testId="workshop-card">
      <Field label="Chosen workshop" htmlFor="w-supplier">
        <select id="w-supplier" className={SELECT} value={fin.data?.chosen_supplier_id ?? ""} onChange={(e) => save.mutate({ chosen_supplier_id: e.target.value || null })}>
          <option value="">Not chosen</option>
          {(suppliersQ.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      <Field label="Linked workshop bill" htmlFor="w-bill">
        <select id="w-bill" className={SELECT} value={fin.data?.workshop_bill_id ?? ""} onChange={(e) => save.mutate({ workshop_bill_id: e.target.value || null })}>
          <option value="">No bill linked</option>
          {bills.map((b) => (
            <option key={b.id} value={b.id}>
              {`${b.invoice_ref} · ${b.bill_date.split("-").reverse().join("/")} · ${formatZarAmount(b.total_incl)}`}
            </option>
          ))}
        </select>
      </Field>
      <Link href="/maintenance/bills" className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
        Open Maintenance workshop bills
      </Link>
    </Card>
  );
}

/* ------------------------------ off road / downtime ------------------------------ */

export function DowntimeCard({ organisationId, incident }: P) {
  const refresh = useInvalidate(incident.id);
  const [from, setFrom] = useState(incident.off_road_from ?? "");
  const [to, setTo] = useState(incident.off_road_to ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const problem = validateOffRoad(from, to);
      if (problem) {
        setError(problem);
        throw new Error("validation");
      }
      setError(null);
      await updateIncident(organisationId, incident.id, { off_road_from: from || null, off_road_to: to || null });
      await addIncidentEvent(organisationId, incident.id, "off_road_updated", { note: "Off-road dates updated" });
    },
    onSuccess: async () => {
      await refresh();
      toast.success("Off-road dates saved");
    },
    onError: (e) => {
      if (!(e instanceof Error && e.message === "validation")) toast.error(getErrorMessage(e));
    },
  });
  const d = downtime(from || null, to || null, sastDate(new Date()));
  return (
    <Card title="Vehicle off road" testId="downtime-card">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Off road from" htmlFor="or-from">
          <IsoDateInput id="or-from" label="Off road from" value={from} onChange={setFrom} />
        </Field>
        <Field label="Back on road" htmlFor="or-to">
          <IsoDateInput id="or-to" label="Back on road" value={to} onChange={setTo} />
        </Field>
      </div>
      {d ? <p className="text-sm font-medium" data-testid="downtime-days">{d.ongoing ? d.label : `Downtime: ${d.label}`}</p> : <p className="text-sm text-muted-foreground">No off-road period recorded.</p>}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <Button type="button" className="min-h-11" disabled={save.isPending} onClick={() => save.mutate()}>
        Save off-road dates
      </Button>
    </Card>
  );
}
