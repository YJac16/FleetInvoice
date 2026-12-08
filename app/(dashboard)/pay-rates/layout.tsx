import { guardModulePage } from "@/lib/auth/module-guard";

export const dynamic = "force-dynamic";

/**
 * Server guard for /pay-rates. Role without payroll:view -> 404 first (main #87 finance
 * isolation), then the payroll entitlement: not entitled -> /app/no-access
 * (lib/auth/module-guard.ts guardModulePage).
 */
export default async function PayRatesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardModulePage("payroll", undefined, "payroll:view");
  return <>{children}</>;
}
