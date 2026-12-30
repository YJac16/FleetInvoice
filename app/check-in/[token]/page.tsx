import type { Metadata } from "next";

import { GoOpsLogo } from "@/components/brand/goops-logo";
import { CheckinForm } from "@/features/rental/components/checkin-form";
import { zar } from "@/features/rental/lib/format";
import { lookupCheckin, type DriverView } from "@/lib/rental/public";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Weekly check-in", robots: { index: false, follow: false } };

export default async function CheckInPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await lookupCheckin(token);
  return (
    <div className="min-h-screen bg-auth-surface">
      <div className="mx-auto w-full max-w-lg px-4 py-8">
        <div className="mb-6"><GoOpsLogo size="lg" /></div>
        {info.status === "ok" ? (
          <CheckinForm token={token} info={info} />
        ) : info.status === "locked" ? (
          <div className="rounded-xl border border-border bg-card p-5">
            <h1 className="text-lg font-semibold">Thanks, your check-in is in.</h1>
            <p className="mt-1 text-sm text-muted-foreground">This link has been used. The office will send a new one next week.</p>
            {info.view ? <Balance view={info.view} /> : null}
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-card p-5">
            <h1 className="text-lg font-semibold">This link is not available</h1>
            <p className="mt-1 text-sm text-muted-foreground">Please ask the office to send you a new one.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Balance({ view }: { view: DriverView }) {
  const z = zar;
  return (
    <p className="mt-3 text-sm">Your balance: <strong className="whitespace-nowrap tabular-nums">{z(view.balance)}</strong>{view.overdue_total > 0 ? <span className="whitespace-nowrap tabular-nums"> (overdue {z(view.overdue_total)})</span> : null}</p>
  );
}
