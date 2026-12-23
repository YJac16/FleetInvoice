import {
  createTenantRow,
  createTenantRows,
  listTenantRows,
  restoreTenantRow,
  softDeleteTenantRow,
  updateTenantRow,
  type ListTenantOptions,
} from "@/services/tenant-entity.service";
import { isMissingRpcError } from "@/features/trips/lib/waybill-billing-readiness";
import { createClient } from "@/lib/supabase/client";
import { writeAuditLog } from "@/services/audit.service";
import type { Employee } from "@/types";

const TABLE = "employees";

export function listEmployees(
  organisationId: string,
  options?: ListTenantOptions
) {
  return listTenantRows<Employee>(TABLE, organisationId, {
    orderBy: "full_name",
    ...options,
  });
}

export type PassengerDirectoryEntry = {
  id: string;
  full_name: string;
  company_id: string | null;
  company_name: string | null;
};

/**
 * Passenger names only (no phone, email or address) for the roles that run
 * attendance and trips but may not read the employees table (00115).
 */
export async function listPassengerDirectory(
  organisationId: string
): Promise<PassengerDirectoryEntry[]> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("staff_passenger_directory", {
    p_organisation_id: organisationId,
  });
  if (error) {
    // App deployed before 00115 (or rollback-00115 run): read the table as
    // before. RLS decides what the caller may see; names only are returned.
    if (!isMissingRpcError(error)) throw error;
    const { data: rows, error: tableError } = await supabase
      .from("employees")
      .select("id, full_name, company_id, companies:company_id (name)")
      .eq("organisation_id", organisationId)
      .is("deleted_at", null)
      .order("full_name");
    if (tableError) throw tableError;
    return ((rows ?? []) as unknown as Array<{
      id: string;
      full_name: string;
      company_id: string | null;
      companies: { name: string } | { name: string }[] | null;
    }>).map((r) => {
      const company = Array.isArray(r.companies) ? r.companies[0] : r.companies;
      return {
        id: r.id,
        full_name: r.full_name,
        company_id: r.company_id,
        company_name: company?.name ?? null,
      };
    });
  }
  return (data as PassengerDirectoryEntry[] | null) ?? [];
}

export async function countPassengers(organisationId: string): Promise<number> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("staff_passenger_count", {
    p_organisation_id: organisationId,
  });
  if (error) {
    // 00115 not applied (yet / any more): old direct count, same filters.
    if (!isMissingRpcError(error)) throw error;
    const { count, error: countError } = await supabase
      .from("employees")
      .select("id", { count: "exact", head: true })
      .eq("organisation_id", organisationId)
      .is("deleted_at", null);
    if (countError) throw countError;
    return count ?? 0;
  }
  return (data as number | null) ?? 0;
}

export const createEmployee = (
  organisationId: string,
  input: Omit<
    Partial<Employee>,
    "id" | "organisation_id" | "created_at" | "updated_at" | "deleted_at" | "created_by"
  > & { full_name: string }
) =>
  createTenantRow<Employee>(TABLE, {
    organisation_id: organisationId,
    ...input,
  });

export async function createEmployeesBulk(
  organisationId: string,
  rows: Array<
    Omit<
      Partial<Employee>,
      | "id"
      | "organisation_id"
      | "created_at"
      | "updated_at"
      | "deleted_at"
      | "created_by"
    > & { full_name: string }
  >
) {
  const created = await createTenantRows<Employee>(
    TABLE,
    rows.map((row) => ({ organisation_id: organisationId, ...row }))
  );
  try {
    await writeAuditLog({
      organisationId,
      action: "employees.imported",
      entityType: "employee",
      metadata: { count: created.length },
    });
  } catch {
    // best-effort
  }
  return created;
}

export const updateEmployee = (id: string, input: Partial<Employee>) =>
  updateTenantRow<Employee>(TABLE, id, input);

export const deleteEmployee = (id: string) => softDeleteTenantRow(TABLE, id);

export async function restoreEmployee(id: string) {
  await restoreTenantRow(TABLE, id);
}
