"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { shareCheckin } from "@/app/(dashboard)/rental-fleet/actions";
import { HandoverForm } from "@/features/rental/components/handover-form";
import { ActionForm, Amt, OpenFile, Pill, Section, useRentalAct } from "@/features/rental/components/rental-ui";
import { canChargeFine, fineDeadlineText, END_TYPE_LABELS, END_TYPES, FINE_FLAG_LABELS, fineFlag, DRIVER_STATUSES, DRIVER_STATUS_LABELS, ODOMETER_FLAG_LABELS, CHECKIN_ISSUE_LABELS, type CheckinIssue } from "@/lib/rental/logic";
import { AMOUNT_CLS, datesInText, dateSA, dateTimeSA, sortStatementDesc, statementTag, zar } from "@/features/rental/lib/format";
import { todayInSast } from "@/lib/profitability/engine";

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const FINE_STATUSES = ["received", "nominated", "accepted", "transferred", "rejected"];

export function DriverPanel(props: {
  driver: { id: string; name: string; phone: string | null };
  profile: R | null; agreement: R | null; position: R | null; gate: R[]; compare: R | null;
  ledger: R[]; payments: R[]; fines: R[]; debts: R[]; checkins: R[]; handovers: R[];
  vehicles: { id: string; label: string }[]; reductions: R[];
}) {
  const { driver, profile, agreement: a, position: p, gate, compare, ledger, payments, fines, debts, checkins, handovers, vehicles, reductions } = props;
  const { act, pending } = useRentalAct();
  const today = todayInSast();
  const [share, setShare] = useState<{ waUrl: string; link: string } | null>(null);
  const missing = gate.filter((g) => !g.ok);
  const gateSorted = [...gate].sort((x, y) => Number(x.ok) - Number(y.ok) || (x.sort_order ?? 0) - (y.sort_order ?? 0));
  const holding = handovers[0]?.kind === "handover";
  const driverVeh = vehicles.map((v) => ({ value: v.id, label: v.label }));

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">
        <Section title="Account">
          {p ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Info label="Balance owed" value={zar(Number(p.balance))} />
                <Info label="Overdue" value={zar(Number(p.overdue_total))} />
                <Info label="Rent owed" value={zar(Number(p.rent_owed))} />
                <Info label="Other owed" value={zar(Number(p.other_owed))} />
                <Info label="1–20 days late" value={zar(Number(p.late_1_20))} />
                <Info label="21+ days late" value={zar(Number(p.late_21_plus))} />
                <Info label="Deposit held" value={`${zar(Number(p.deposit_held))} of ${zar(Number(p.deposit_required))}`} />
                <Info label="Arrears cap" value={p.cap == null ? "—" : zar(Number(p.cap))} />
              </div>
              {p.over_cap ? (
                <div className="space-y-2 rounded-md border border-red-500/40 bg-red-500/10 p-3">
                  <p className="font-medium text-red-700 dark:text-red-300">Over the arrears cap. New handovers are blocked until an admin reviews.</p>
                  <ActionForm fn="rental_review_cap" fixed={{ p_driver: driver.id }} submit="Record review" fields={[
                    { name: "p_until", label: "Reviewed until", type: "date", required: true },
                    { name: "p_note", label: "Review note", required: true },
                  ]} />
                </div>
              ) : null}
              {Number(p.closed_debt) > 0 ? <p className="text-muted-foreground">Closed-rental debt: <Amt v={Number(p.closed_debt)} /> (outside active arrears)</p> : null}
            </>
          ) : <p className="text-muted-foreground">No account yet. Create an agreement first.</p>}
        </Section>

        <Section title="Record payment">
          <ActionForm fn="rental_record_payment" fixed={{ p_driver: driver.id, p_confirm: true }} submit="Record confirmed payment" fields={[
            { name: "p_amount", label: "Amount (R)", type: "number", required: true },
            { name: "p_method", label: "Method", type: "select", required: true, defaultValue: "eft", options: [{ value: "eft", label: "EFT" }, { value: "cash", label: "Cash" }] },
            { name: "p_received_by", label: "Received by (who took cash)" },
            { name: "p_received_on", label: "Date", type: "date", defaultValue: today },
            { name: "p_reference", label: "Reference" },
            { name: "p_proof_path", label: "Proof (optional)", type: "file", folder: "proofs" },
            { name: "p_deposit_marked", label: "Deposit payment", type: "checkbox" },
          ]} />
          {payments.filter((x) => x.status === "pending").map((x) => (
            <div key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2">
              <span className="break-words">Proof of <Amt v={Number(x.amount)} /> · {x.reference ?? "no reference"} <OpenFile path={x.proof_path} label="proof" /></span>
              <span className="flex gap-2">
                <Button size="sm" disabled={pending} onClick={() => act("rental_confirm_payment", { p_payment: x.id, p_amount: Number(x.amount) }, "Payment confirmed")}>Confirm</Button>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => { const r = window.prompt("Reason for rejecting?"); if (r) act("rental_reject_payment", { p_payment: x.id, p_reason: r }, "Rejected"); }}>Reject</Button>
              </span>
            </div>
          ))}
        </Section>

        <Section title="Add fine, excess or repair">
          <ActionForm fn="rental_add_charge" fixed={{ p_driver: driver.id, p_agreement: a?.id ?? null }} submit="Add charge" fields={[
            { name: "p_entry_type", label: "Type", type: "select", required: true, options: [{ value: "fine", label: "Fine" }, { value: "excess", label: "Excess" }, { value: "repair", label: "Repair contribution" }, { value: "adjustment", label: "Adjustment (± R)" }] },
            { name: "p_amount", label: "Amount (R)", type: "number", required: true },
            { name: "p_reason", label: "Reason *", required: true },
            { name: "p_document_path", label: "Document *", type: "file", folder: "documents" },
          ]} />
          <p className="text-xs text-muted-foreground">Fines, excess and repairs need a reason and a document. Instalments can be set per charge in the ledger below.</p>
        </Section>

        <Section title="Statement">
          <div className="max-h-96 overflow-auto">
            <table className="w-full min-w-[20rem] text-xs">
              <thead className="text-left text-muted-foreground"><tr><th className="py-1.5 pr-3">Date</th><th className="min-w-[9rem] pr-3">Entry</th><th className="text-right">Amount</th></tr></thead>
              <tbody>
                {sortStatementDesc(ledger).map((l) => {
                  const tag = statementTag(l, today);
                  return (
                    <tr key={l.id} className="border-t border-border align-top">
                      <td className="py-2 pr-3 whitespace-nowrap">{dateSA(l.due_date ?? l.created_at)}</td>
                      <td className="min-w-[9rem] pr-3 leading-snug break-words">
                        {tag === "deposit" ? <Pill tone="muted">Deposit</Pill> : null}{tag === "scheduled" ? <Pill tone="warn">Scheduled</Pill> : null}{tag ? " " : ""}
                        {String(l.entry_type).replace(/_/g, " ")}{l.bucket === "closed_debt" ? " (closed debt)" : ""}{l.reason ? ` – ${l.reason}` : ""} <OpenFile path={l.document_path} label="doc" />
                      </td>
                      <td className={`text-right ${AMOUNT_CLS}`}>{zar(Number(l.amount))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">The ledger is append-only. Corrections are new adjustments.</p>
        </Section>
      </div>

      <div className="min-w-0 space-y-4">
        <Section title="Driver status & profile">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={profile?.status === "approved" ? "ok" : profile?.status === "ended" ? "muted" : "warn"}>{DRIVER_STATUS_LABELS[(profile?.status ?? "awaiting_approval") as keyof typeof DRIVER_STATUS_LABELS]}</Pill>
          </div>
          <ActionForm fn="rental_set_driver_status" fixed={{ p_driver: driver.id }} submit="Change status" fields={[
            { name: "p_status", label: "Status", type: "select", required: true, defaultValue: profile?.status ?? "awaiting_approval", options: DRIVER_STATUSES.map((s) => ({ value: s, label: DRIVER_STATUS_LABELS[s] })) },
            { name: "p_note", label: "Note" },
          ]} />
          <ActionForm fn="rental_save_driver_profile" fixed={{ p_driver: driver.id }} submit="Save profile" fields={[
            { name: "p_is_foreign", label: "Foreign national (needs work permit)", type: "checkbox", defaultValue: Boolean(profile?.is_foreign) },
            { name: "p_emergency_name", label: "Emergency contact", defaultValue: profile?.emergency_contact_name ?? "" },
            { name: "p_emergency_phone", label: "Emergency phone", defaultValue: profile?.emergency_contact_phone ?? "" },
            { name: "p_platform_name", label: "Platform (Uber / Bolt)", defaultValue: profile?.platform_name ?? "" },
            { name: "p_platform_ref", label: "Platform profile ref", defaultValue: profile?.platform_profile_ref ?? "" },
          ]} />
        </Section>

        <Section title="Agreement">
          {a ? (
            <p className="break-words">
              <Amt v={Number(a.weekly_rent)} />/week · pay day {a.payment_day} · deposit <Amt v={Number(a.deposit_required)} /> · {a.status}
              {a.signed_at ? <> · signed <OpenFile path={a.signed_document_path} label="agreement" /></> : " · not signed"}
            </p>
          ) : <p className="text-muted-foreground">No agreement yet.</p>}
          <ActionForm fn="rental_save_agreement" fixed={{ p_id: a?.id ?? null, p_driver: driver.id, p_relief: null }} submit={a ? "Update agreement" : "Create agreement"} fields={[
            { name: "p_vehicle", label: "Car", type: "select", required: true, defaultValue: a?.vehicle_id ?? "", options: driverVeh },
            { name: "p_weekly_rent", label: "Weekly rent (R)", type: "number", required: true, defaultValue: a?.weekly_rent ?? "" },
            { name: "p_payment_day", label: "Payment day (1=Mon … 7=Sun)", type: "number", required: true, defaultValue: a?.payment_day ?? 1 },
            { name: "p_deposit_required", label: "Deposit required (R)", type: "number", defaultValue: a?.deposit_required ?? 0 },
            { name: "p_deposit_plan_weekly", label: "Weekly deposit top-up (R)", type: "number", defaultValue: a?.deposit_plan_weekly ?? "" },
            { name: "p_start", label: "Start date", type: "date", required: true, defaultValue: a?.start_date ?? today },
            { name: "p_planned_end", label: "Planned end", type: "date", defaultValue: a?.planned_end_date ?? "" },
            { name: "p_rules", label: "Reduced-rent rules", type: "textarea", defaultValue: a?.reduced_rent_rules ?? "" },
          ]} />
          {a && !a.signed_at ? (
            <ActionForm fn="rental_sign_agreement" fixed={{ p_agreement: a.id }} submit="Record signed agreement" fields={[{ name: "p_document_path", label: "Signed copy *", type: "file", required: true, folder: "agreements" }]} />
          ) : null}
          {a ? (
            <details className="rounded-md border border-border p-2">
              <summary className="cursor-pointer text-xs text-muted-foreground">Reduce rent for a period ({reductions.length} on record)</summary>
              <div className="pt-2">
                <ActionForm fn="rental_add_reduction" fixed={{ p_agreement: a.id }} submit="Add reduction" fields={[
                  { name: "p_from", label: "From week (Mon)", type: "date", required: true },
                  { name: "p_to", label: "To week", type: "date", required: true },
                  { name: "p_reduced_rent", label: "Reduced weekly rent (R)", type: "number", required: true },
                  { name: "p_reason", label: "Reason *", required: true },
                ]} />
              </div>
            </details>
          ) : null}
          {a?.status === "active" ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => act("rental_generate_charges", {}, "Weekly charges are up to date")}>Generate this week&apos;s rent (safe to repeat)</Button>
          ) : null}
        </Section>

        <Section title="Handover gate">
          {!a ? <p className="text-muted-foreground">Create an agreement to see the gate.</p> : (
            <>
              <p className={missing.length ? "font-medium text-red-700 dark:text-red-300" : "font-medium text-emerald-700 dark:text-emerald-300"}>
                {missing.length ? `Blocked: ${missing.length} item(s) missing. There is no override.` : "All checks pass. Handover is allowed."}
              </p>
              <ul className="space-y-1">
                {gateSorted.map((g) => (
                  <li key={g.item_key} className="flex min-w-0 items-start gap-2">
                    <Pill tone={g.ok ? "ok" : "bad"}>{g.ok ? "OK" : "Missing"}</Pill>
                    <span className="break-words">{g.label}{g.detail ? <span className="text-xs text-muted-foreground"> – {datesInText(g.detail)}</span> : null}</span>
                  </li>
                ))}
              </ul>
              <details className="rounded-md border border-border p-2">
                <summary className="cursor-pointer text-xs text-muted-foreground">Mark a document as present (licence and PrDP expiry are set on the Drivers page)</summary>
                <div className="pt-2">
                  <ActionForm fn="rental_save_compliance_item" fixed={{ p_driver: driver.id, p_vehicle: null }} submit="Save document" fields={[
                    { name: "p_key", label: "Document", type: "select", required: true, options: [
                      ["id_document", "ID / passport"], ["work_permit", "Work permit"],
                      ["proof_of_address", "Proof of address"], ["platform_profile", "Uber/Bolt profile"],
                    ].map(([value, label]) => ({ value, label })) },
                    { name: "p_present", label: "Present", type: "checkbox", defaultValue: true },
                    { name: "p_expires_on", label: "Expires", type: "date" },
                    { name: "p_document_path", label: "File", type: "file", folder: "documents" },
                    { name: "p_note", label: "Note" },
                  ]} />
                </div>
              </details>
            </>
          )}
        </Section>

        {a && a.status !== "ended" ? (
          <Section title={holding ? "Return the car" : "Hand over the car"}>
            {!holding && missing.length ? <p className="text-muted-foreground">Handover is blocked until everything above is OK.</p> : null}
            <HandoverForm agreementId={a.id} driverId={driver.id} kind={holding ? "return" : "handover"} />
            {compare?.complete ? (
              <div className="rounded-md border border-border p-2 text-xs">
                <p className="font-medium">Handover vs return</p>
                <p>{compare.km_driven} km driven · fuel {compare.fuel_out} → {compare.fuel_back}</p>
                {[compare.spare_wheel_missing && "spare wheel missing", compare.jack_missing && "jack missing", compare.tools_missing && "tools missing", compare.keys_missing > 0 && `${compare.keys_missing} key(s) missing`, compare.fuel_lower && "fuel lower than at handover", compare.tracker_ok_back === false && "tracker not working"].filter(Boolean).map((x) => <p key={String(x)} className="text-red-700 dark:text-red-300">• {String(x)}</p>)}
                <p className="text-muted-foreground">Review this before settling the deposit.</p>
              </div>
            ) : null}
          </Section>
        ) : null}

        <Section title="Weekly check-in">
          {a?.status === "active" ? (
            <div className="space-y-2">
              <Button size="sm" disabled={pending} onClick={async () => {
                const r = await shareCheckin({ agreementId: a.id, driverId: driver.id, origin: window.location.origin });
                if (!r.ok) return toast.error(r.error);
                setShare(r.data!);
                window.open(r.data!.waUrl, "_blank", "noopener");
              }}>Share on WhatsApp</Button>
              {share ? <p className="break-all text-xs text-muted-foreground">Private link (shown once): {share.link}</p> : null}
            </div>
          ) : <p className="text-muted-foreground">Check-in links need an active agreement.</p>}
          <ul className="space-y-2">
            {checkins.map((c) => (
              <li key={c.id} className="rounded-md border border-border p-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span>{dateTimeSA(c.submitted_at)} · {c.odometer} km</span>
                  {c.odometer_status === "flagged" ? <Pill tone="warn">Flagged: {(c.odometer_flags as string[]).map((f) => ODOMETER_FLAG_LABELS[f] ?? f).join(", ")}</Pill> : <Pill tone="ok">{c.odometer_status}</Pill>}
                  {c.all_ok ? <Pill tone="ok">All OK</Pill> : <Pill tone={c.needs_attention ? "bad" : "warn"}>{(c.issues as string[]).map((i) => CHECKIN_ISSUE_LABELS[i as CheckinIssue] ?? i).join(", ")}</Pill>}
                </div>
                <div className="mt-1 flex flex-wrap gap-2">
                  {c.needs_attention && !c.acknowledged_at ? <Button size="sm" variant="outline" disabled={pending} onClick={() => act("rental_acknowledge_checkin", { p_checkin: c.id }, "Acknowledged")}>Acknowledge alert</Button> : null}
                  {c.odometer_status === "flagged" ? (
                    <>
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => { const n = window.prompt("Reason for accepting this reading?"); if (n) act("rental_review_checkin", { p_checkin: c.id, p_decision: "accept", p_corrected_odometer: null, p_note: n }, "Reading accepted"); }}>Accept reading</Button>
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => { const v = window.prompt("Corrected odometer (km)?"); const n = v ? window.prompt("Reason for the correction?") : null; if (v && n) act("rental_review_checkin", { p_checkin: c.id, p_decision: "correct", p_corrected_odometer: Number(v), p_note: n }, "Reading corrected"); }}>Correct</Button>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Section>

        <Section title={`Fines (${fines.length})`}>
          {fines.map((f) => {
            const flag = fineFlag({ status: f.status, nominationDeadline: f.nomination_deadline }, today);
            return (
              <div key={f.id} className="space-y-1 rounded-md border border-border p-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{f.notice_number ?? "No notice no."}</span><Amt v={Number(f.amount)} /><Pill tone={["accepted", "transferred"].includes(f.status) ? "ok" : f.status === "rejected" ? "muted" : "warn"}>{String(f.status).replace(/^./, (c: string) => c.toUpperCase())}</Pill>
                  {f.charged_at ? <Pill tone="warn">Charged to driver</Pill> : null}
                  {flag ? <Pill tone={flag.level === "seven_days" ? "warn" : "bad"}>{FINE_FLAG_LABELS[flag.level]}</Pill> : null}
                  <OpenFile path={f.document_path} label="notice" />
                </div>
                <p className="text-muted-foreground">{fineDeadlineText({ status: f.status, nominationDeadline: f.nomination_deadline }, today, dateSA)}</p>
                <div className="flex flex-wrap gap-2">
                  {FINE_STATUSES.filter((s) => s !== f.status).map((s) => (
                    <Button key={s} size="sm" variant="outline" disabled={pending} onClick={() => act("rental_set_fine_status", { p_fine: f.id, p_status: s, p_note: null }, `Marked ${s}`)}>{s}</Button>
                  ))}
                  {canChargeFine({ status: f.status, charged_at: f.charged_at }) ? <Button size="sm" disabled={pending} onClick={() => { const r = window.prompt("Reason for charging the driver?"); if (r) act("rental_charge_fine", { p_fine: f.id, p_reason: r, p_document_path: f.document_path, p_instalments: null }, "Charged to driver"); }}>Charge driver</Button> : null}
                </div>
              </div>
            );
          })}
          <details className="rounded-md border border-border p-2">
            <summary className="cursor-pointer text-xs text-muted-foreground">Log a fine (the car and offence time find the holder)</summary>
            <div className="pt-2">
              <ActionForm fn="rental_save_fine" fixed={{ p_id: null }} submit="Save fine" fields={[
                { name: "p_vehicle", label: "Car", type: "select", required: true, defaultValue: a?.vehicle_id ?? "", options: driverVeh },
                { name: "p_offence_at", label: "Offence time", type: "datetime-local", required: true },
                { name: "p_notice", label: "Notice number" }, { name: "p_authority", label: "Authority" },
                { name: "p_amount", label: "Amount (R)", type: "number", required: true },
                { name: "p_issued_on", label: "Issued", type: "date" }, { name: "p_due_on", label: "Pay by", type: "date" },
                { name: "p_nomination_deadline", label: "Nomination deadline (printed)", type: "date" },
                { name: "p_document_path", label: "Notice file", type: "file", folder: "fines" },
              ]} />
            </div>
          </details>
        </Section>

        {a && a.status === "active" ? (
          <Section title="End the rental">
            <ActionForm fn="rental_end_agreement" fixed={{ p_agreement: a.id }} submit="End rental" confirm="End this rental? Rent stops at the end date." fields={[
              { name: "p_end_type", label: "Reason type", type: "select", required: true, options: END_TYPES.map((t) => ({ value: t, label: END_TYPE_LABELS[t] })) },
              { name: "p_end_date", label: "Confirmed end date", type: "date", required: true, defaultValue: today },
              { name: "p_reason", label: "Reason *", required: true },
            ]} />
          </Section>
        ) : null}
        {a && a.status === "ended" && !a.settled_at ? (
          <Section title="Final statement">
            <p className="text-muted-foreground">Deposit is applied first, the rest is refunded, and any leftover becomes closed-rental debt.</p>
            <Button size="sm" disabled={pending} onClick={() => { if (window.confirm("Settle the deposit now?")) act("rental_settle_deposit", { p_agreement: a.id, p_refund_reference: null }, "Settled"); }}>Settle deposit</Button>
          </Section>
        ) : null}
        {debts.filter((d) => d.status === "open").map((d) => (
          <Section key={d.id} title={`Closed-rental debt ${zar(Number(d.amount))}`}>
            <ActionForm fn="rental_collect_closed_debt" fixed={{ p_debt: d.id }} submit="Record collection" fields={[
              { name: "p_amount", label: "Amount (R)", type: "number", required: true }, { name: "p_received_by", label: "Received by" }, { name: "p_note", label: "Note" },
            ]} />
            <Button size="sm" variant="outline" disabled={pending} onClick={() => { const r = window.prompt("Reason for writing this off?"); if (r) act("rental_writeoff_closed_debt", { p_debt: d.id, p_reason: r }, "Written off"); }}>Write off</Button>
          </Section>
        ))}

        <Section title="Platform deactivation">
          <ActionForm fn="rental_save_deactivation" fixed={{ p_id: null, p_driver: driver.id, p_reinstated_on: null }} submit="Record deactivation" fields={[
            { name: "p_platform", label: "Platform", type: "select", required: true, options: [{ value: "Uber", label: "Uber" }, { value: "Bolt", label: "Bolt" }, { value: "Other", label: "Other" }] },
            { name: "p_deactivated_on", label: "Date", type: "date", required: true, defaultValue: today },
            { name: "p_reason", label: "Reason *", required: true },
            { name: "p_rent_effect", label: "Rent while deactivated", type: "select", required: true, defaultValue: "continues", options: [{ value: "continues", label: "Continues" }, { value: "reduced", label: "Reduced" }, { value: "stops", label: "Stops" }] },
            { name: "p_reduced_rent", label: "Reduced rent (R)", type: "number" },
          ]} />
        </Section>
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`font-medium ${AMOUNT_CLS}`}>{value}</p>
    </div>
  );
}
