import { guardModulePage } from "@/lib/auth/module-guard";

export const dynamic = "force-dynamic";

/**
 * Server guard for /invoices. Role without invoices:view -> 404 first (main #87 finance
 * isolation), then the billing entitlement: not entitled -> /app/no-access
 * (lib/auth/module-guard.ts guardModulePage).
 */
export default async function InvoicesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardModulePage("billing", undefined, "invoices:view");
  return <>{children}</>;
}
