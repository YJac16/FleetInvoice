import { notFound } from "next/navigation";

import { AMOUNT_CLS, dateSA, dateTimeSA, sortStatementDesc, statementTag, zar } from "@/features/rental/lib/format";
import { todayInSast } from "@/lib/profitability/engine";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Summary = {
  driver_name: string; status: string | null; vehicle_name: string | null; vehicle_registration: string | null;
  view: { balance: number; rent_owed: number; other_owed: number; overdue_total: number; late_1_20: number; late_21_plus: number; credit: number; deposit_held: number; deposit_required: number; weekly_rent: number };
  next_rent_due: string | null; checkin_due_at: string | null; checkin_done_this_week: boolean; last_checkin_at: string | null;
  statement: { at: string; label: string; amount: number; due_date: string | null; reason: string | null; running_balance: number }[];
};

const z = zar;
const sast = dateTimeSA;

/** The signed-in rental driver's own account only: balance, arrears, reminders. No profit, costs or margins. */
export default async function MyRentalPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("rental_my_summary");
  if (error || !data) notFound();
  const s = data as Summary;
  const v = s.view;
  return (
    <div className="min-w-0 space-y-4 pb-4">
      <div>
        <h1 className="text-xl font-semibold">My rental</h1>
        <p className="break-words text-sm text-muted-foreground">{s.vehicle_name ? `${s.vehicle_name}${s.vehicle_registration ? ` · ${s.vehicle_registration}` : ""}` : "No car assigned"}</p>
      </div>

      <section className="rounded-2xl border border-border bg-card p-4">
        <p className="text-xs text-muted-foreground">You owe</p>
        <p className="text-3xl font-semibold whitespace-nowrap tabular-nums">{z(v.balance)}</p>
        {v.overdue_total > 0 ? <p className="mt-1 text-sm text-red-700 dark:text-red-300">Overdue: {z(v.overdue_total)}</p> : <p className="mt-1 text-sm text-emerald-700 dark:text-emerald-300">Nothing overdue</p>}
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-muted-foreground">Weekly rent</dt><dd className="font-medium whitespace-nowrap tabular-nums">{z(v.weekly_rent)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Rent owed</dt><dd className="font-medium whitespace-nowrap tabular-nums">{z(v.rent_owed)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Fines and other</dt><dd className="font-medium whitespace-nowrap tabular-nums">{z(v.other_owed)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Deposit held</dt><dd className="font-medium whitespace-nowrap tabular-nums">{z(v.deposit_held)} of {z(v.deposit_required)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">1–20 days late</dt><dd className="font-medium whitespace-nowrap tabular-nums">{z(v.late_1_20)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">21+ days late</dt><dd className="font-medium whitespace-nowrap tabular-nums">{z(v.late_21_plus)}</dd></div>
        </dl>
      </section>

      <section className="rounded-2xl border border-border bg-card p-4 text-sm">
        <h2 className="mb-2 font-medium">Reminders</h2>
        <ul className="space-y-1">
          <li>Next rent due: {s.next_rent_due ?? "—"}</li>
          <li>{s.checkin_done_this_week ? "This week’s check-in is done." : `Weekly check-in due: ${s.checkin_due_at ? sast(s.checkin_due_at) : "—"}. Use the WhatsApp link from the office.`}</li>
          {s.last_checkin_at ? <li className="text-muted-foreground">Last check-in: {sast(s.last_checkin_at)}</li> : null}
        </ul>
      </section>

      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="mb-2 text-sm font-medium">Statement</h2>
        <ul className="divide-y divide-border text-sm">
          {sortStatementDesc(s.statement).map((l, i) => {
            const tag = statementTag(l, todayInSast());
            return (
            <li key={i} className="flex min-w-0 items-start justify-between gap-4 py-2.5">
              <span className="min-w-0 flex-1 leading-snug break-words">{tag === "deposit" ? <span className="mr-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">Deposit</span> : null}{tag === "scheduled" ? <span className="mr-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">Scheduled</span> : null}{l.label}{l.reason ? <span className="block text-xs text-muted-foreground">{l.reason}</span> : null}<span className="block text-xs text-muted-foreground">{l.due_date ? `Due ${dateSA(l.due_date)}` : sast(l.at)}</span></span>
              <span className={`shrink-0 text-right ${AMOUNT_CLS}`}>{z(l.amount)}</span>
            </li>
            );
          })}
          {s.statement.length === 0 ? <li className="py-2 text-muted-foreground">No entries yet.</li> : null}
        </ul>
      </section>
    </div>
  );
}
