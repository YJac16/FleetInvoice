import type { Permission } from "@/lib/permissions";
import type { ReportType } from "@/features/reports/schemas/report";

/**
 * Which report kinds a caller sees, by permission only. The commercial report
 * (invoices, plus payroll runs unless hidden) requires invoices:view; callers
 * without it do not get the commercial kind at all. Payroll runs inside it
 * additionally require payroll:view and are hidden otherwise.
 */
export function visibleReportKinds(
  kinds: readonly ReportType[],
  can: (permission: Permission) => boolean,
  hidePayroll = false
): { kinds: ReportType[]; hidePayroll: boolean } {
  return {
    kinds: kinds.filter((k) => k !== "commercial" || can("invoices:view")),
    hidePayroll: hidePayroll || !can("payroll:view"),
  };
}
