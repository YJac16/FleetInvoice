"use client";

import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import Link from "next/link";

import { useOrg } from "@/components/layout/org-context";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import { canSeePricingExtras, fuelBasisInfo } from "@/features/settings/lib/pricing-extras";
import { getPricingExtrasState } from "@/services/org-extras.service";

const linkCls = "inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4";

/**
 * Settings > Organisation > Pricing (S13). Entirely read-only: links to the existing pages and one
 * displayed setting. The unlock (feature_pricing_settings) belongs to the platform owner and is off,
 * so rates stay as they are today. Renders nothing for anyone except the org admin and platform owner.
 */
export function PricingExtrasCard({ organisationId }: { organisationId: string }) {
  const { activeRole, isPlatformOwner } = useOrg();
  const allowed = canSeePricingExtras(activeRole, isPlatformOwner);
  const q = useQuery({ queryKey: ["pricing-extras-state", organisationId], queryFn: () => getPricingExtrasState(organisationId), enabled: allowed, retry: false });
  if (!allowed) return null;
  const basis = fuelBasisInfo(q.data?.fuelBasis);
  const flagOn = q.data?.flagOn === true;

  return (
    <CollapsibleCard id="pricing-extras" wide title="Pricing" summary="Read only. Rates stay as they are today.">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-3" data-testid="pricing-locked">
        <div className="min-w-0">
          <p className="text-sm font-medium">Pricing settings</p>
          <p className="text-sm text-muted-foreground">
            {q.isLoading ? "Loading…" : flagOn ? "Unlocked by the platform owner, but nothing here can be edited." : "Off. Nothing here can be edited."}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
          <Lock className="size-3" aria-hidden />
          Locked until signed off
        </span>
      </div>

      <dl className="divide-y rounded-xl border">
        <div className="space-y-1 px-3 py-3" data-testid="pricing-pay">
          <dt className="text-sm font-medium">Driver pay rate</dt>
          <dd className="text-sm text-muted-foreground">Set on the Pay rates page. Not editable here.</dd>
          <dd><Link href="/pay-rates" className={linkCls}>Open Pay rates</Link></dd>
        </div>
        <div className="space-y-1 px-3 py-3" data-testid="pricing-client">
          <dt className="text-sm font-medium">Per-client rates</dt>
          <dd className="text-sm text-muted-foreground">Set on the Rate cards and Route prices pages. Not editable here.</dd>
          <dd className="flex flex-wrap gap-x-5">
            <Link href="/rate-cards" className={linkCls}>Open Rate cards</Link>
            <Link href="/route-prices" className={linkCls}>Open Route prices</Link>
          </dd>
        </div>
        <div className="space-y-1 px-3 py-3" data-testid="pricing-fuel">
          <dt className="text-sm font-medium">Fuel price basis</dt>
          <dd className="text-sm" data-testid="fuel-basis-value">{q.isLoading ? "Loading…" : basis.label}</dd>
          <dd className="text-sm text-muted-foreground">{basis.detail}</dd>
        </div>
      </dl>
    </CollapsibleCard>
  );
}
