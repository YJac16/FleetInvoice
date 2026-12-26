import Link from "next/link";
import { FileText, ShieldCheck, type LucideIcon } from "lucide-react";

import { CountUp } from "@/components/shared/count-up";
import { Card, CardContent } from "@/components/ui/card";
import type { DashboardSummary } from "@/features/dashboard/lib/summary";
import { formatZarAmount } from "@/features/invoices/lib/invoice-print-format";

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Morning summary: real numbers; small charts sit beside it (dashboard-visuals). */
export function DashboardSummaryCards({
  summary,
  inline = false,
}: {
  summary: DashboardSummary;
  /** Render the cards as direct grid items of the parent KPI strip (no grid of their own). */
  inline?: boolean;
}) {
  const { invoices, vehiclesDue } = summary;
  const items: Array<{
    key: string;
    title: string;
    href?: string;
    lines: string[];
    icon: LucideIcon;
  }> = [];

  if (invoices && invoices.count > 0) {
    items.push({
      key: "invoices",
      title: "Unpaid invoices",
      href: "/invoices",
      icon: FileText,
      lines: [`${plural(invoices.count, "invoice")} issued`, formatZarAmount(invoices.total)],
    });
  }
  if (vehiclesDue) {
    const lines: string[] = [];
    if (vehiclesDue.overdue) lines.push(`${vehiclesDue.overdue} overdue`);
    if (vehiclesDue.dueSoon) lines.push(`${vehiclesDue.dueSoon} due in 30 days`);
    items.push({
      key: "vehicles",
      title: "Vehicle papers",
      href: "/compliance",
      icon: ShieldCheck,
      lines,
    });
  }
  if (items.length === 0) return null;

  return (
    <div
      className={inline ? "contents" : "grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3 sm:gap-4"}
      data-testid="dashboard-summary"
    >
      {items.map((item, index) => {
        const Icon = item.icon;
        const card = (
          <Card
            style={{ "--go-i": index } as React.CSSProperties}
            className="go-rise go-lift h-full rounded-2xl border-border/80 shadow-none"
          >
            <CardContent className="space-y-1 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-muted-foreground">{item.title}</p>
                <span
                  aria-hidden
                  className="grid size-8 place-items-center rounded-lg bg-[#e6f0ff] text-[#0050c8] dark:bg-[#006dff]/20 dark:text-[#7db2ff]"
                >
                  <Icon className="size-4" />
                </span>
              </div>
              {item.lines.map((line, i) => (
                <p
                  key={line}
                  className={
                    i === 0
                      ? "text-2xl font-semibold tracking-tight tabular-nums"
                      : "text-sm tabular-nums"
                  }
                >
                  {i === 0 ? <CountUp value={line} /> : line}
                </p>
              ))}
            </CardContent>
          </Card>
        );
        return item.href ? (
          <Link key={item.key} href={item.href} className="block rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-[#006dff]">
            {card}
          </Link>
        ) : (
          <div key={item.key}>{card}</div>
        );
      })}
    </div>
  );
}
