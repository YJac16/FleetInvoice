import type { CustomFieldDef, CustomFieldEntity, VehicleCategory } from "@/features/settings/lib/custom-fields";
import { findMissingRequiredDocs, DRIVER_DOC_LABELS, type DriverDocRow, type DriverDocType, type RequiredDocRow } from "@/features/settings/lib/required-docs";
import { cleanRequiredFields, TRIP_RULES_OFF, type TripRules } from "@/features/settings/lib/trip-rules";
import { createClient } from "@/lib/supabase/client";
import type { ComplianceMissingRow } from "@/services/compliance.service";

/**
 * Drivers and vehicles extras (S10): required-documents checklist (N4), vehicle categories and
 * custom fields (N5). Everything is behind org_settings flags that default to off. Admin and
 * manager can read the flags (RLS); every write here is admin-only (RLS), flags go through
 * settings_patch_org_settings. No pricing, banking or rate tables are touched.
 */

type FlagKey = "feature_required_driver_docs" | "feature_custom_fields" | "feature_csv_export";

/** True only when the org flag is on. A role that cannot read org_settings reads as off. */
export async function readOrgFlag(organisationId: string, key: FlagKey): Promise<boolean> {
  const { data, error } = await createClient().from("org_settings").select(key).eq("organisation_id", organisationId).maybeSingle();
  if (error) return false;
  return (data as Record<string, unknown> | null)?.[key] === true;
}

/* ---------- N4: required documents checklist ---------- */

export type RequiredDocsState = { flagOn: boolean; rows: RequiredDocRow[] };

export async function getRequiredDocsState(organisationId: string): Promise<RequiredDocsState> {
  const supabase = createClient();
  const [flag, rows] = await Promise.all([
    supabase.from("org_settings").select("feature_required_driver_docs").eq("organisation_id", organisationId).maybeSingle(),
    supabase.from("org_required_driver_docs").select("doc_type, required").eq("organisation_id", organisationId),
  ]);
  if (flag.error) throw flag.error;
  if (rows.error) throw rows.error;
  return {
    flagOn: (flag.data as { feature_required_driver_docs?: boolean } | null)?.feature_required_driver_docs === true,
    rows: (rows.data ?? []) as RequiredDocRow[],
  };
}

export async function saveRequiredDoc(organisationId: string, docType: DriverDocType, required: boolean): Promise<void> {
  const { error } = await createClient()
    .from("org_required_driver_docs")
    .upsert({ organisation_id: organisationId, doc_type: docType, required }, { onConflict: "organisation_id,doc_type" });
  if (error) throw error;
}

/**
 * Compliance "missing" rows against the checklist. Returns [] without reading anything else while
 * the flag is off (or unreadable), so Compliance is unchanged by default.
 */
export async function listMissingRequiredDocs(organisationId: string): Promise<ComplianceMissingRow[]> {
  if (!(await readOrgFlag(organisationId, "feature_required_driver_docs"))) return [];
  const supabase = createClient();
  const [req, drivers, docs] = await Promise.all([
    supabase.from("org_required_driver_docs").select("doc_type, required").eq("organisation_id", organisationId),
    supabase.from("drivers").select("id, full_name").eq("organisation_id", organisationId).eq("status", "active").is("deleted_at", null),
    supabase
      .from("driver_documents")
      .select("driver_id, doc_type, is_current, deleted_at, review_status")
      .eq("organisation_id", organisationId)
      .eq("is_current", true)
      .is("deleted_at", null),
  ]);
  if (req.error) throw req.error;
  if (drivers.error) throw drivers.error;
  if (docs.error) throw docs.error;
  const missing = findMissingRequiredDocs(
    ((drivers.data ?? []) as { id: string; full_name: string | null }[]).map((d) => ({ id: d.id, name: d.full_name?.trim() || "Unnamed driver" })),
    (docs.data ?? []) as DriverDocRow[],
    (req.data ?? []) as RequiredDocRow[]
  );
  return missing.map((m) => ({
    category: "missing_required_doc",
    entity_kind: "driver",
    entity_id: m.driverId,
    entity_name: `${m.driverName} (${DRIVER_DOC_LABELS[m.docType]})`,
    link_path: `/drivers/${m.driverId}/capture`,
  }));
}

/* ---------- N5: vehicle categories and custom fields ---------- */

export type CustomFieldsState = { flagOn: boolean; categories: VehicleCategory[]; defs: CustomFieldDef[] };

export async function getCustomFieldsState(organisationId: string): Promise<CustomFieldsState> {
  const supabase = createClient();
  const [flag, cats, defs] = await Promise.all([
    supabase.from("org_settings").select("feature_custom_fields").eq("organisation_id", organisationId).maybeSingle(),
    supabase.from("org_vehicle_categories").select("id, name, active").eq("organisation_id", organisationId).order("name"),
    supabase
      .from("org_custom_field_defs")
      .select("id, entity, label, field_type, options, required, sort_order, active")
      .eq("organisation_id", organisationId)
      .order("sort_order")
      .order("label"),
  ]);
  if (flag.error) throw flag.error;
  if (cats.error) throw cats.error;
  if (defs.error) throw defs.error;
  return {
    flagOn: (flag.data as { feature_custom_fields?: boolean } | null)?.feature_custom_fields === true,
    categories: (cats.data ?? []) as VehicleCategory[],
    defs: (defs.data ?? []) as CustomFieldDef[],
  };
}

export async function addVehicleCategory(organisationId: string, name: string): Promise<void> {
  const { error } = await createClient().from("org_vehicle_categories").insert({ organisation_id: organisationId, name });
  if (error) throw error;
}

export async function updateVehicleCategory(organisationId: string, id: string, patch: { name?: string; active?: boolean }): Promise<void> {
  const { error } = await createClient().from("org_vehicle_categories").update(patch).eq("id", id).eq("organisation_id", organisationId);
  if (error) throw error;
}

export async function addCustomFieldDef(
  organisationId: string,
  def: { entity: CustomFieldEntity; label: string; field_type: string; options: string[] | null; required: boolean; sort_order: number }
): Promise<void> {
  const { error } = await createClient().from("org_custom_field_defs").insert({ organisation_id: organisationId, ...def });
  if (error) throw error;
}

export async function updateCustomFieldDef(organisationId: string, id: string, patch: { required?: boolean; active?: boolean; label?: string }): Promise<void> {
  const { error } = await createClient().from("org_custom_field_defs").update(patch).eq("id", id).eq("organisation_id", organisationId);
  if (error) throw error;
}

/** Runtime read for a Drivers / Vehicles / Trips form. flagOn=false means: render nothing. */
export type CustomFieldsRuntime = { flagOn: boolean; defs: CustomFieldDef[]; values: Record<string, string>; categories: VehicleCategory[]; categoryId: string | null };

const OFF: CustomFieldsRuntime = { flagOn: false, defs: [], values: {}, categories: [], categoryId: null };

export async function getCustomFieldsRuntime(organisationId: string, entity: CustomFieldEntity, entityId: string | undefined): Promise<CustomFieldsRuntime> {
  if (!(await readOrgFlag(organisationId, "feature_custom_fields"))) return OFF;
  const supabase = createClient();
  const [defs, vals, cats, veh] = await Promise.all([
    supabase
      .from("org_custom_field_defs")
      .select("id, entity, label, field_type, options, required, sort_order, active")
      .eq("organisation_id", organisationId)
      .eq("entity", entity)
      .eq("active", true),
    entityId
      ? supabase.from("custom_field_values").select("field_id, value").eq("organisation_id", organisationId).eq("entity_id", entityId)
      : Promise.resolve({ data: [], error: null }),
    entity === "vehicle"
      ? supabase.from("org_vehicle_categories").select("id, name, active").eq("organisation_id", organisationId).order("name")
      : Promise.resolve({ data: [], error: null }),
    entity === "vehicle" && entityId
      ? supabase.from("vehicles").select("category_id").eq("id", entityId).eq("organisation_id", organisationId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (defs.error) throw defs.error;
  if (vals.error) throw vals.error;
  if (cats.error) throw cats.error;
  if (veh.error) throw veh.error;
  const values: Record<string, string> = {};
  for (const v of (vals.data ?? []) as { field_id: string; value: string | null }[]) values[v.field_id] = v.value ?? "";
  return {
    flagOn: true,
    defs: (defs.data ?? []) as CustomFieldDef[],
    values,
    categories: (cats.data ?? []) as VehicleCategory[],
    categoryId: (veh.data as { category_id?: string | null } | null)?.category_id ?? null,
  };
}

/** Admin write (RLS). Empty value removes the row so unticked or cleared fields leave nothing behind. */
export async function saveCustomFieldValues(organisationId: string, entityId: string, values: Record<string, string>): Promise<void> {
  const supabase = createClient();
  const keep = Object.entries(values).filter(([, v]) => v.trim() !== "");
  const clear = Object.entries(values).filter(([, v]) => v.trim() === "").map(([k]) => k);
  if (keep.length > 0) {
    const { error } = await supabase.from("custom_field_values").upsert(
      keep.map(([field_id, value]) => ({ field_id, organisation_id: organisationId, entity_id: entityId, value: value.trim(), updated_at: new Date().toISOString() })),
      { onConflict: "field_id,entity_id" }
    );
    if (error) throw error;
  }
  if (clear.length > 0) {
    const { error } = await supabase.from("custom_field_values").delete().eq("organisation_id", organisationId).eq("entity_id", entityId).in("field_id", clear);
    if (error) throw error;
  }
}

export async function setVehicleCategory(organisationId: string, vehicleId: string, categoryId: string | null): Promise<void> {
  const { error } = await createClient().from("vehicles").update({ category_id: categoryId }).eq("id", vehicleId).eq("organisation_id", organisationId);
  if (error) throw error;
}

/* ---------- N6: trip rules ---------- */


/**
 * Required trip fields for the office trip dialogs. Off (nothing enforced) when the flag is off or
 * the role cannot read org_settings. Existing trips are never changed: this only gates a save.
 */
export async function getTripRules(organisationId: string): Promise<TripRules> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("feature_trip_rules, trip_required_fields, trip_number_format")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error || !data) return TRIP_RULES_OFF;
  const r = data as { feature_trip_rules?: boolean; trip_required_fields?: string[] | null; trip_number_format?: string | null };
  if (r.feature_trip_rules !== true) return TRIP_RULES_OFF;
  return { flagOn: true, required: cleanRequiredFields(r.trip_required_fields), format: r.trip_number_format ?? null };
}

/** Settings card read: same data, but the saved values show even while the flag is off. */
export async function getTripRulesState(organisationId: string): Promise<TripRules> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("feature_trip_rules, trip_required_fields, trip_number_format")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  const r = (data ?? {}) as { feature_trip_rules?: boolean; trip_required_fields?: string[] | null; trip_number_format?: string | null };
  return { flagOn: r.feature_trip_rules === true, required: cleanRequiredFields(r.trip_required_fields), format: r.trip_number_format ?? null };
}

/* ---------- N7: service types and preferred workshops ---------- */

export type ServiceType = { id: string; name: string; active: boolean; sort_order: number };
export type WorkshopRow = { id: string; name: string; active: boolean; preferred: boolean };
export type WorkshopsState = { flagOn: boolean; serviceTypes: ServiceType[]; suppliers: WorkshopRow[] };

export async function getWorkshopsState(organisationId: string): Promise<WorkshopsState> {
  const supabase = createClient();
  const [flag, types, sup] = await Promise.all([
    supabase.from("org_settings").select("feature_preferred_workshops").eq("organisation_id", organisationId).maybeSingle(),
    supabase.from("maintenance_service_types").select("id, name, active, sort_order").eq("organisation_id", organisationId).order("sort_order").order("name"),
    supabase.from("suppliers").select("id, name, active, preferred").eq("organisation_id", organisationId).is("deleted_at", null).order("name"),
  ]);
  if (flag.error) throw flag.error;
  if (types.error) throw types.error;
  if (sup.error) throw sup.error;
  return {
    flagOn: (flag.data as { feature_preferred_workshops?: boolean } | null)?.feature_preferred_workshops === true,
    serviceTypes: (types.data ?? []) as ServiceType[],
    suppliers: (sup.data ?? []) as WorkshopRow[],
  };
}

export async function addServiceType(organisationId: string, name: string, sortOrder: number): Promise<void> {
  const { error } = await createClient().from("maintenance_service_types").insert({ organisation_id: organisationId, name, sort_order: sortOrder });
  if (error) throw error;
}

export async function updateServiceType(organisationId: string, id: string, patch: { active?: boolean }): Promise<void> {
  const { error } = await createClient().from("maintenance_service_types").update(patch).eq("id", id).eq("organisation_id", organisationId);
  if (error) throw error;
}

/* ---------- N8 / N9 / N10: insights, branding, CSV ---------- */

export type InsightsState = {
  fuelFlagOn: boolean;
  fuelPct: number | null;
  accentFlagOn: boolean;
  accent: string | null;
  csvOn: boolean;
};

/** Settings card read (admin and manager can read org_settings by RLS). */
export async function getInsightsState(organisationId: string): Promise<InsightsState> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("feature_fuel_income_flag, fuel_income_flag_pct, feature_brand_accent, brand_accent_color, feature_csv_export")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    fuelFlagOn: r.feature_fuel_income_flag === true,
    fuelPct: r.fuel_income_flag_pct === null || r.fuel_income_flag_pct === undefined ? null : Number(r.fuel_income_flag_pct),
    accentFlagOn: r.feature_brand_accent === true,
    accent: typeof r.brand_accent_color === "string" ? r.brand_accent_color : null,
    csvOn: r.feature_csv_export === true,
  };
}

/** Threshold for the fuel card, or null when off, unset or unreadable (non-finance roles read nothing). */
export async function getFuelIncomeThreshold(organisationId: string): Promise<number | null> {
  try {
    const s = await getInsightsState(organisationId);
    return s.fuelFlagOn ? s.fuelPct : null;
  } catch {
    return null;
  }
}

/** Brand accent only when its flag is on and a colour is saved. */
export async function getBrandAccent(organisationId: string): Promise<string | null> {
  try {
    const s = await getInsightsState(organisationId);
    return s.accentFlagOn && s.accent ? s.accent : null;
  } catch {
    return null;
  }
}

/** Income for the period: issued and paid invoices whose period lies inside [from, toExclusive). Finance roles only (RLS). */
export async function getInvoiceIncome(organisationId: string, from: string, toExclusive: string): Promise<number | null> {
  const { data, error } = await createClient()
    .from("invoices")
    .select("total")
    .eq("organisation_id", organisationId)
    .in("status", ["issued", "paid"])
    .is("deleted_at", null)
    .gte("period_start", from)
    .lt("period_end", toExclusive);
  if (error) return null;
  return ((data ?? []) as { total: number | string | null }[]).reduce((sum, r) => sum + (Number(r.total) || 0), 0);
}

/* ---------- S13: pricing extras, read-only ---------- */

export type PricingExtrasState = { flagOn: boolean; fuelBasis: string };

/**
 * Reads only the two org_settings columns shown in the read-only pricing section. It never reads or
 * writes any pricing table, and nothing here can change a price.
 */
export async function getPricingExtrasState(organisationId: string): Promise<PricingExtrasState> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("feature_pricing_settings, fuel_price_basis")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  const r = (data ?? {}) as { feature_pricing_settings?: boolean; fuel_price_basis?: string | null };
  return { flagOn: r.feature_pricing_settings === true, fuelBasis: r.fuel_price_basis || "slip" };
}
