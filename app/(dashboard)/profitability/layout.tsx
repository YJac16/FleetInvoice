import { guardProfitabilityPage } from "@/lib/profitability/server";

export const dynamic = "force-dynamic";

/**
 * Server guard for /profitability: signed in, organisation_admin or platform_owner,
 * organisation on the Scale plan. Everyone else gets a 404 and never reaches any data.
 */
export default async function ProfitabilityLayout({ children }: { children: React.ReactNode }) {
  await guardProfitabilityPage();
  return <>{children}</>;
}
