"use client";

import { useOptimistic } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { usePendingNavigation } from "@/components/shared/pending-navigation";
import { OWNER_FILTER_LABELS } from "@/lib/owner-tag";
import { OWNER_FILTERS, PERIOD_MONTHS } from "@/features/maintenance/lib/worth-keeping";

const OWNER_LABEL: Record<string, string> = OWNER_FILTER_LABELS;

export function WorthKeepingFilters({ months, owner }: { months: number; owner: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const { pending, run } = usePendingNavigation();
  // The chosen value stays visible while the server renders the new list.
  const [shownMonths, setShownMonths] = useOptimistic(months);
  const [shownOwner, setShownOwner] = useOptimistic(owner);

  function set(key: "months" | "owner", value: string) {
    const next = new URLSearchParams(params.toString());
    next.set(key, value);
    run(() => {
      if (key === "months") setShownMonths(Number(value));
      else setShownOwner(value);
      router.replace(`${pathname}?${next.toString()}`);
    });
  }

  const select = "h-10 w-full rounded-lg border bg-background px-3 text-sm";
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:max-w-md" aria-busy={pending}>
      <label className="space-y-1 text-xs text-muted-foreground">
        Period
        <select className={select} value={shownMonths} onChange={(e) => set("months", e.target.value)}>
          {PERIOD_MONTHS.map((m) => (
            <option key={m} value={m}>
              {m === 1 ? "Last month" : `Last ${m} months`}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-xs text-muted-foreground">
        Owner
        <select className={select} value={shownOwner} onChange={(e) => set("owner", e.target.value)}>
          {OWNER_FILTERS.map((o) => (
            <option key={o} value={o}>
              {OWNER_LABEL[o]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
