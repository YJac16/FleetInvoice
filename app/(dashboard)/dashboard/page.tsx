import { Suspense } from "react";

import { SearchParamsBoundary } from "@/components/shared/search-params-boundary";
import { DashboardPage } from "@/features/dashboard/components/dashboard-page";
import { ProfitabilityDashboardCard } from "@/features/dashboard/components/profitability-card.server";
import { getDashboardMaintenanceDue } from "@/features/dashboard/lib/maintenance-card.server";

export const dynamic = "force-dynamic";

export default async function Page() {
  // Server-side, same access rule as /maintenance; null hides the card.
  const maintenanceDue = await getDashboardMaintenanceDue();
  return (
    <SearchParamsBoundary>
      <DashboardPage
        maintenanceDue={maintenanceDue}
        profitabilitySlot={
          // Streams in on its own: a slow or failing profitability query cannot hold up the dashboard.
          <Suspense fallback={null}>
            <ProfitabilityDashboardCard />
          </Suspense>
        }
      />
    </SearchParamsBoundary>
  );
}
