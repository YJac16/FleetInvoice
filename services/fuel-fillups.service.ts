import { createClient } from "@/lib/supabase/client";
import { isMissingRpcError } from "@/lib/postgrest-errors";
import {
  listTenantRows,
  type ListTenantOptions,
} from "@/services/tenant-entity.service";
import type {
  FuelFillup,
  FuelPriceSource,
  FuelPriceStatus,
  UnpricedFuelFillup,
} from "@/types";

const TABLE = "fuel_fillups";
export const FUEL_SLIP_BUCKET = "fuel-slips";

/**
 * Never `select *` on fuel_fillups: unit_price, total_amount, currency,
 * price_status, price_source, priced_at and the slip_* / review columns are
 * hidden from authenticated (00086 / 00107). Amounts and billing status come
 * from the finance-only list_fuel_fillup_amounts RPC.
 */
export const FUEL_FILLUP_SAFE_COLUMNS =
  "id, organisation_id, vehicle_id, driver_id, company_id, filled_at, odometer_km, litres, station_name, notes, created_by, created_at, updated_at, deleted_at, fuel_type";

export const FUEL_FILLUP_SELECT = `${FUEL_FILLUP_SAFE_COLUMNS}, vehicles:vehicle_id (id, name, registration_number), companies:company_id (id, name), drivers:driver_id (id, full_name)`;

type FuelAmountRow = {
  id: string;
  unit_price: number | null;
  total_amount: number | null;
  currency: string | null;
  price_status: FuelPriceStatus | null;
  price_source: FuelPriceSource | null;
  priced_at: string | null;
  slip_litres: number | null;
  slip_price_per_litre: number | null;
  slip_total: number | null;
  reviewed_at: string | null;
  has_slip_photo: boolean | null;
};

const EMPTY_AMOUNTS: Omit<FuelAmountRow, "id"> = {
  unit_price: null,
  total_amount: null,
  currency: null,
  price_status: null,
  price_source: null,
  priced_at: null,
  slip_litres: null,
  slip_price_per_litre: null,
  slip_total: null,
  reviewed_at: null,
  has_slip_photo: null,
};

/**
 * Money columns for the fill-ups the caller may price (00107 RPC:
 * admin/manager/platform owner only; everyone else gets no rows).
 * If the RPC is missing (older DB), fall back to the money columns directly
 * (RLS + 00086 column grants still apply); 42501 there means no amounts.
 * A missing amount stays null: it is never shown or totalled as R0.
 */
export async function loadFuelFillupAmounts(
  organisationId: string
): Promise<FuelAmountRow[]> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("list_fuel_fillup_amounts", {
    p_organisation_id: organisationId,
  });
  if (!error) return (data ?? []) as FuelAmountRow[];
  if (!isMissingRpcError(error)) throw error;

  const fallback = await supabase
    .from(TABLE)
    .select("id, unit_price, total_amount, currency")
    .eq("organisation_id", organisationId)
    .is("deleted_at", null);
  if (fallback.error) {
    if ((fallback.error as { code?: string }).code === "42501") return [];
    throw fallback.error;
  }
  type LegacyAmountRow = Pick<FuelAmountRow, "id" | "total_amount" | "currency"> & {
    unit_price: number | null;
  };
  return ((fallback.data ?? []) as LegacyAmountRow[]).map((r) => ({ ...EMPTY_AMOUNTS, ...r }));
}

export async function listFuelFillups(
  organisationId: string,
  options?: ListTenantOptions & { includeAmounts?: boolean }
): Promise<FuelFillup[]> {
  const { includeAmounts, ...listOptions } = options ?? {};
  const rows = await listTenantRows<FuelFillup>(TABLE, organisationId, {
    orderBy: "filled_at",
    ...listOptions,
    select: FUEL_FILLUP_SELECT,
  });
  const masked = rows.map((r) => ({ ...r, ...EMPTY_AMOUNTS }));
  if (!includeAmounts) return masked;

  const amounts = await loadFuelFillupAmounts(organisationId);
  const byId = new Map(amounts.map((a) => [a.id, a]));
  return masked.map((r) => {
    const a = byId.get(r.id);
    if (!a) return r;
    const { id: _id, ...money } = a;
    void _id;
    return { ...r, ...money };
  });
}

/**
 * No price is ever sent. The slip photo is optional at the DB (00107, Product
 * 9 Dec): null saves a needs_price fill-up that shows on the checklist as
 * no_slip_photo. To attach one, upload it with uploadFuelSlip first and pass
 * the returned path. The driver form will require it once upload ships.
 */
export type LogFuelFillupInput = {
  organisationId: string;
  vehicleId: string;
  odometerKm: number;
  litres: number;
  slipPhotoPath: string | null;
  fuelType?: string | null;
  companyId?: string | null;
  driverId?: string | null;
  filledAt?: string | null;
  stationName?: string | null;
  notes?: string | null;
};

/**
 * log_fuel_fillup (00107) refuses a price from non-finance callers, ignores
 * (and audits) one from finance callers, and never returns money to drivers.
 * The amount is entered later from the slip photo (reviewFuelFillup).
 */
export async function logFuelFillup(
  input: LogFuelFillupInput
): Promise<FuelFillup> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("log_fuel_fillup", {
    p_organisation_id: input.organisationId,
    p_vehicle_id: input.vehicleId,
    p_odometer_km: input.odometerKm,
    p_litres: input.litres,
    p_company_id: input.companyId ?? null,
    p_driver_id: input.driverId ?? null,
    p_filled_at: input.filledAt ?? null,
    p_station_name: input.stationName ?? null,
    p_notes: input.notes ?? null,
    p_fuel_type: input.fuelType ?? null,
    p_slip_photo_path: input.slipPhotoPath ?? null,
  });
  if (error) throw error;
  return data as FuelFillup;
}

const SLIP_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

/**
 * Storage path for a slip: `<org>/<uploader uid>/<random>.<ext>`. The 00107
 * storage policies only accept this shape, with the caller's own uid.
 */
export function fuelSlipPath(
  organisationId: string,
  userId: string,
  mimeType: string,
  id: string = crypto.randomUUID()
): string {
  const ext = SLIP_EXTENSIONS[mimeType];
  if (!ext) throw new Error("Slip photo must be a JPEG, PNG, WebP or HEIC image");
  return `${organisationId}/${userId}/${id}.${ext}`;
}

/** Uploads a slip photo to the private fuel-slips bucket; returns its path. */
export async function uploadFuelSlip(
  organisationId: string,
  file: File
): Promise<string> {
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Not signed in");
  const path = fuelSlipPath(organisationId, auth.user.id, file.type);
  const { error } = await supabase.storage
    .from(FUEL_SLIP_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}

export type ReviewFuelFillupInput = {
  organisationId: string;
  fillupId: string;
  litres?: number | null;
  fuelType?: string | null;
  slipDate?: string | null;
  slipPricePerLitre?: number | null;
  slipTotal?: number | null;
  note?: string | null;
};

/** Admin review (00107): confirm/correct litres, fuel type, slip date and enter the slip amount. */
export async function reviewFuelFillup(input: ReviewFuelFillupInput): Promise<FuelFillup> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("admin_review_fuel_fillup", {
    p_organisation_id: input.organisationId,
    p_fillup_id: input.fillupId,
    p_litres: input.litres ?? null,
    p_fuel_type: input.fuelType ?? null,
    p_slip_date: input.slipDate ?? null,
    p_slip_price_per_litre: input.slipPricePerLitre ?? null,
    p_slip_total: input.slipTotal ?? null,
    p_note: input.note ?? null,
  });
  if (error) throw error;
  return data as FuelFillup;
}

/** Admin checklist: fill-ups awaiting a slip amount or review (no money). */
export async function listUnpricedFuelFillups(
  organisationId: string,
  options?: { companyId?: string | null; weekStart?: string | null }
): Promise<UnpricedFuelFillup[]> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("list_unpriced_fuel_fillups", {
    p_organisation_id: organisationId,
    p_company_id: options?.companyId ?? null,
    p_week_start: options?.weekStart ?? null,
  });
  if (error) throw error;
  return (data ?? []) as UnpricedFuelFillup[];
}

/** Dashboard fuel cards (litres for everyone; cost only for finance roles, via the amounts RPC). */
export type FuelRangeSummary = {
  fillups: number;
  litres: number;
  /** Rand total of priced fill-ups in the range; null unless amounts were requested. */
  cost: number | null;
  /** Fill-ups in the range with no price yet (never counted as R0). */
  unpriced: number;
};

/**
 * Fuel fill-ups whose date falls in [from, toExclusive) (SAST dates).
 * Litres only come from the safe columns. Amounts are requested only for
 * finance roles (the RPC returns nothing for anyone else).
 */
export async function getFuelRangeSummary(
  organisationId: string,
  from: string,
  toExclusive: string,
  includeCost: boolean
): Promise<FuelRangeSummary> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(TABLE)
    .select("id, litres") // safe columns only
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .gte("filled_at", `${from}T00:00:00+02:00`)
    .lt("filled_at", `${toExclusive}T00:00:00+02:00`);
  if (error) throw error;
  const rows = (data ?? []) as Array<{ id: string; litres: number | string | null }>;
  const litres = rows.reduce((s, r) => s + (Number(r.litres) || 0), 0);
  if (!includeCost) return { fillups: rows.length, litres, cost: null, unpriced: 0 };

  const amounts = await loadFuelFillupAmounts(organisationId);
  const byId = new Map(amounts.map((a) => [a.id, a.total_amount]));
  let cost = 0;
  let unpriced = 0;
  for (const r of rows) {
    const t = byId.get(r.id);
    if (t === null || t === undefined) unpriced += 1;
    else cost += Number(t) || 0;
  }
  return { fillups: rows.length, litres, cost, unpriced };
}
