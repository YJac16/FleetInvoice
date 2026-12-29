import "server-only";

import { ProfitabilityCard } from "@/features/dashboard/components/profitability-card";
import { getDashboardProfitability } from "@/lib/profitability/server";

/**
 * Async server wrapper, rendered inside <Suspense> so the dashboard never waits for it.
 * Renders nothing for anyone who is not Scale + organisation admin / platform owner, and
 * on any error (getDashboardProfitability catches).
 */
export async function ProfitabilityDashboardCard() {
  const data = await getDashboardProfitability();
  return data ? <ProfitabilityCard data={data} /> : null;
}
