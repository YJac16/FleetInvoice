import { notFound } from "next/navigation";

import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

/**
 * GoOps v2 hide package: /employees is hidden -> /app/no-access
 * (lib/hidden-routes.ts). With the hide config rolled back it 404s, as before
 * this release (demo focus pass: the admin Employees UI is hidden).
 * features/employees/** and services/employees.service.ts stay in the repo
 * (attendance dialogs use the service). The /employee/* portal is separate.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- Next.js passes children; the page never renders
export default async function EmployeesLayout(_props: { children: React.ReactNode }) {
  await guardHiddenRoute("/employees");
  notFound();
}
