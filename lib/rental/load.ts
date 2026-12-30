import "server-only";

import { dateSA, daysLabel, zar } from "@/features/rental/lib/format";
import type { RentalAccess } from "@/lib/rental/server";
import { mapCostItem, mapIncident, type CostItemRow, type IncidentRpcRow } from "@/lib/profitability/mappers";
import { addDays, todayInSast, type DateRange } from "@/lib/profitability/engine";
import {
  daysBetween,
  evaluateRentalVehicles,
  fineFlag,
  missedCheckins,
  renewalBand,
  driverStanding,
  type Badge,
  type RentalSignals,
  type RentalVehicleRaw,
} from "@/lib/rental/logic";

type Ok = Extract<RentalAccess, { status: "ok" }>;
const num = (v: unknown) => Number(v ?? 0);

export type ActionItem = { key: string; level: "urgent" | "warn" | "info"; title: string; detail: string; href?: string };

export type RentalOverview = {
  today: string;
  rentDue: number; // weekly rent of active agreements
  rentCollected: number; // confirmed payments this week
  proofsToConfirm: number;
  arrears: { current: number; late1: number; late21: number };
  overCap: number;
  items: ActionItem[];
  drivers: {
    id: string; name: string; vehicle: string | null; vehicleId: string | null; status: string; agreementId: string | null;
    balance: number; overdue: number; depositHeld: number; overCap: boolean; closedDebt: number; weeklyRent: number; standing: Badge;
  }[];
  vehicles: { id: string; name: string; registration: string | null; status: string }[];
};

export async function loadRentalOverview(access: Ok): Promise<RentalOverview> {
  const { supabase, organisationId: org } = access;
  const today = todayInSast();
  const weekStart = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const [pos, veh, drv, vprof, dprof, fines, pays, checkins, agreements, settings, debtRows] = await Promise.all([
    supabase.rpc("rental_positions", { p_org: org }),
    supabase.from("vehicles").select("id,name,registration_number,license_disc_expires_on,operating_permit_expires_on").eq("organisation_id", org).eq("fleet_label", "rental_fleet").is("deleted_at", null),
    supabase.from("drivers").select("id,full_name,license_expires_on,pdp_expires_on").eq("organisation_id", org).eq("fleet_label", "rental_fleet").is("deleted_at", null),
    supabase.from("rental_vehicle_profiles").select("vehicle_id,status").eq("organisation_id", org),
    supabase.from("rental_driver_profiles").select("driver_id,status").eq("organisation_id", org),
    supabase.from("rental_fines").select("id,driver_id,notice_number,status,nomination_deadline").eq("organisation_id", org),
    supabase.from("rental_payments").select("id,driver_id,amount,status,source,received_on,confirmed_at").eq("organisation_id", org),
    supabase.from("rental_checkins").select("id,agreement_id,week_start,odometer_status,needs_attention,acknowledged_at,issues").eq("organisation_id", org),
    supabase.from("rental_agreements").select("id,driver_id,vehicle_id,start_date,end_date,status,weekly_rent,end_type,created_at").eq("organisation_id", org).order("created_at", { ascending: false }),
    supabase.from("rental_settings").select("*").eq("organisation_id", org).maybeSingle(),
    supabase.from("rental_closed_debts").select("driver_id,amount,status").eq("organisation_id", org),
  ]);
  for (const r of [pos, veh, drv, vprof, dprof, fines, pays, checkins, agreements]) if (r.error) throw new Error(r.error.message);

  const vName = new Map((veh.data ?? []).map((v) => [v.id as string, `${v.name}${v.registration_number ? ` (${v.registration_number})` : ""}`]));
  const dName = new Map((drv.data ?? []).map((d) => [d.id as string, d.full_name as string]));
  const vStatus = new Map((vprof.data ?? []).map((v) => [v.vehicle_id as string, v.status as string]));
  const dStatus = new Map((dprof.data ?? []).map((v) => [v.driver_id as string, v.status as string]));
  const active = (agreements.data ?? []).filter((a) => a.status === "active");
  const items: ActionItem[] = [];

  const positions = (pos.data ?? []) as Record<string, unknown>[];
  const latestAgreement = new Map<string, { status: string; end_type: string | null }>();
  for (const a of agreements.data ?? []) if (!latestAgreement.has(a.driver_id as string)) latestAgreement.set(a.driver_id as string, { status: a.status as string, end_type: (a.end_type as string) ?? null });
  const debtSum = (id: string, wanted: (st: string) => boolean) =>
    (debtRows.data ?? []).filter((d) => d.driver_id === id && wanted(String(d.status))).reduce((t, d) => t + num(d.amount), 0);
  const drivers = positions.map((p) => ({
    id: p.driver_id as string,
    name: (p.driver_name as string) ?? dName.get(p.driver_id as string) ?? "Driver",
    vehicle: p.vehicle_id ? vName.get(p.vehicle_id as string) ?? null : null,
    vehicleId: (p.vehicle_id as string) ?? null,
    status: dStatus.get(p.driver_id as string) ?? "approved",
    agreementId: (p.agreement_id as string) ?? null,
    balance: num(p.balance), overdue: num(p.overdue_total), depositHeld: num(p.deposit_held),
    overCap: p.over_cap === true, closedDebt: num(p.closed_debt), weeklyRent: num(p.weekly_rent),
    standing: driverStanding({
      endType: latestAgreement.get(p.driver_id as string)?.end_type ?? null,
      agreementStatus: latestAgreement.get(p.driver_id as string)?.status ?? (p.agreement_status as string) ?? null,
      driverStatus: dStatus.get(p.driver_id as string) ?? null,
      closedDebtOpen: debtSum(p.driver_id as string, (st) => st === "open"),
      closedDebtWrittenOff: debtSum(p.driver_id as string, (st) => st === "written_off"),
      overCap: p.over_cap === true, overdue: num(p.overdue_total),
      hasActiveAgreement: (latestAgreement.get(p.driver_id as string)?.status ?? (p.agreement_status as string) ?? null) === "active",
    }),
  }));
  const arrears = positions.reduce<{ current: number; late1: number; late21: number }>(
    (a, p) => ({ current: a.current + num(p.current_due), late1: a.late1 + num(p.late_1_20), late21: a.late21 + num(p.late_21_plus) }),
    { current: 0, late1: 0, late21: 0 }
  );
  for (const d of drivers) {
    if (d.overCap) items.push({ key: `cap-${d.id}`, level: "urgent", title: `${d.name} is over the arrears cap`, detail: "New handovers are blocked until you review.", href: `/rental-fleet/drivers/${d.id}` });
    if (d.closedDebt > 0) items.push({ key: `cd-${d.id}`, level: "info", title: `${d.name}: closed-rental debt`, detail: `${zar(d.closedDebt)} to collect or write off.`, href: `/rental-fleet/drivers/${d.id}` });
  }

  const pendingProofs = (pays.data ?? []).filter((p) => p.status === "pending");
  if (pendingProofs.length) items.push({ key: "proofs", level: "warn", title: `${pendingProofs.length} proof${pendingProofs.length === 1 ? "" : "s"} of payment to confirm`, detail: "Counts only once confirmed." });
  const rentCollected = (pays.data ?? []).filter((p) => p.status === "confirmed" && String(p.received_on ?? "") >= weekStart).reduce((s, p) => s + num(p.amount), 0);

  for (const f of fines.data ?? []) {
    const flag = fineFlag({ status: f.status as string, nominationDeadline: (f.nomination_deadline as string) ?? null }, today);
    if (flag) items.push({ key: `fine-${f.id}`, level: flag.level === "seven_days" ? "warn" : "urgent", title: `Fine ${f.notice_number ?? ""} – ${dName.get(f.driver_id as string) ?? "driver"}`, detail: flag.daysLeft < 0 ? `Nomination deadline ${dateSA(f.nomination_deadline as string)} · ${daysLabel(-flag.daysLeft)} overdue` : `Nomination deadline ${dateSA(f.nomination_deadline as string)} · in ${daysLabel(flag.daysLeft)}`, href: `/rental-fleet/drivers/${f.driver_id}` });
  }

  const s = (settings.data ?? {}) as Record<string, unknown>;
  const checked = new Map<string, Set<string>>();
  for (const c of checkins.data ?? []) {
    const set = checked.get(c.agreement_id as string) ?? new Set<string>();
    set.add(c.week_start as string);
    checked.set(c.agreement_id as string, set);
    if (c.needs_attention && !c.acknowledged_at) items.push({ key: `alert-${c.id}`, level: "urgent", title: "Check-in alert: brakes / warning lights", detail: "Open the driver to acknowledge.", href: "/rental-fleet" });
    if (c.odometer_status === "flagged") items.push({ key: `odo-${c.id}`, level: "warn", title: "Odometer reading flagged", detail: "Review and correct or accept.", href: "/rental-fleet" });
  }
  for (const a of active) {
    const m = missedCheckins({
      startDate: a.start_date as string, endDate: (a.end_date as string) ?? null,
      checkedWeeks: checked.get(a.id as string) ?? new Set(), now: new Date(),
      settings: s.checkin_time ? { checkinDow: num(s.checkin_dow), checkinTime: String(s.checkin_time).slice(0, 5), missedPauseAfter: num(s.missed_pause_after) || 2, weeklyKmLimit: num(s.weekly_km_limit) || 3000 } : undefined,
    });
    if (m.missedWeeks.length) items.push({ key: `miss-${a.id}`, level: m.prompt ? "urgent" : "warn", title: `${dName.get(a.driver_id as string) ?? "Driver"}: ${m.consecutive} missed check-in${m.consecutive === 1 ? "" : "s"}`, detail: m.prompt ? "Consider pausing the rental or recalling the car. Nothing is switched off automatically." : "Send the link again.", href: `/rental-fleet/drivers/${a.driver_id}` });
  }

  for (const v of veh.data ?? []) {
    for (const [label, d] of [["Licence disc", v.license_disc_expires_on], ["E-hailing permit", v.operating_permit_expires_on]] as const) {
      const b = renewalBand((d as string) ?? null, today);
      if (b) items.push({ key: `v-${v.id}-${label}`, level: b.band === "expired" || b.band === 7 ? "urgent" : "warn", title: `${v.name}: ${label}`, detail: b.band === "expired" ? "Expired" : `Renews in ${daysLabel(b.daysLeft)} (${b.band}-day alert)`, href: `/rental-fleet/vehicles/${v.id}` });
    }
    const st = vStatus.get(v.id as string);
    if (st && ["workshop", "impounded", "missing"].includes(st)) items.push({ key: `vs-${v.id}`, level: st === "available" ? "info" : "warn", title: `${v.name}: ${st === "missing" ? "awaiting recovery" : st}`, detail: "Off the road.", href: `/rental-fleet/vehicles/${v.id}` });
  }
  for (const d of drv.data ?? []) {
    for (const [label, x] of [["Licence", d.license_expires_on], ["PrDP", d.pdp_expires_on]] as const) {
      const b = renewalBand((x as string) ?? null, today);
      if (b) items.push({ key: `d-${d.id}-${label}`, level: b.band === "expired" || b.band === 7 ? "urgent" : "warn", title: `${d.full_name}: ${label}`, detail: b.band === "expired" ? "Expired" : `Renews in ${daysLabel(b.daysLeft)}`, href: `/rental-fleet/drivers/${d.id}` });
    }
  }
  const order = { urgent: 0, warn: 1, info: 2 } as const;
  items.sort((a, b) => order[a.level] - order[b.level]);

  return {
    today,
    rentDue: active.reduce((s2, a) => s2 + num(a.weekly_rent), 0),
    rentCollected,
    proofsToConfirm: pendingProofs.length,
    arrears,
    overCap: drivers.filter((d) => d.overCap).length,
    items,
    drivers,
    vehicles: (veh.data ?? []).map((v) => ({ id: v.id as string, name: v.name as string, registration: (v.registration_number as string) ?? null, status: vStatus.get(v.id as string) ?? "available" })),
  };
}

export type RentalProfitabilityData = ReturnType<typeof evaluateRentalVehicles> & { range: DateRange };

/** Per-rental-car profitability for the /profitability "Rental fleet" tab. Fails soft to null. */
export async function loadRentalProfitability(access: Ok, range: DateRange): Promise<RentalProfitabilityData> {
  const { supabase, organisationId: org } = access;
  const rpcArgs = { p_organisation_id: org, p_from: range.from, p_to: range.to };
  const [rows, items, incidents, checkins, vprof, debts, agrs] = await Promise.all([
    supabase.rpc("rental_profitability_rows", { p_org: org, p_from: range.from, p_to: range.to }),
    supabase.from("vehicle_cost_items").select("id, vehicle_id, kind, name, frequency, amount, start_date, end_date").eq("organisation_id", org),
    supabase.rpc("profitability_incidents", rpcArgs),
    supabase.from("rental_checkins").select("vehicle_id,submitted_at,odometer,corrected_odometer,odometer_status,needs_attention,acknowledged_at").eq("organisation_id", org).order("submitted_at", { ascending: false }),
    supabase.from("rental_vehicle_profiles").select("vehicle_id,status,status_changed_at").eq("organisation_id", org),
    supabase.from("rental_closed_debts").select("agreement_id,amount,status").eq("organisation_id", org).eq("status", "open"),
    supabase.from("rental_agreements").select("id,vehicle_id").eq("organisation_id", org),
  ]);
  for (const r of [rows, items, incidents, checkins, vprof, debts, agrs]) if (r.error) throw new Error(r.error.message);

  const signals = new Map<string, RentalSignals>();
  for (const v of vprof.data ?? []) signals.set(v.vehicle_id as string, { status: v.status as string, latestOdometer: null, weeklyKm: null, openAlerts: 0 });
  const seen = new Map<string, number[]>();
  for (const c of checkins.data ?? []) {
    const id = c.vehicle_id as string;
    const sig = signals.get(id) ?? { latestOdometer: null, weeklyKm: null, openAlerts: 0 };
    if (c.needs_attention && !c.acknowledged_at) sig.openAlerts++;
    if (c.odometer_status === "flagged") sig.openAlerts++;
    const valid = c.odometer_status === "accepted" || c.odometer_status === "confirmed";
    const reading = c.corrected_odometer ?? c.odometer;
    if (valid && reading != null) {
      const list = seen.get(id) ?? [];
      list.push(Number(reading));
      seen.set(id, list);
    }
    signals.set(id, sig);
  }
  for (const [id, list] of seen) {
    const sig = signals.get(id)!;
    sig.latestOdometer = list[0];
    sig.weeklyKm = list.length > 1 ? Math.max(0, list[0] - list[1]) : null;
  }

  const vehicles: RentalVehicleRaw[] = ((rows.data ?? []) as Record<string, unknown>[]).map((r) => ({
    vehicleId: r.vehicle_id as string, vehicleName: r.vehicle_name as string, registration: (r.vehicle_registration as string) ?? null,
    rentCharged: num(r.rent_charged), rentCollected: num(r.rent_collected), overdueArrears: num(r.overdue_arrears),
    maintenanceCost: num(r.maintenance_cost), maintenanceRecords: num(r.maintenance_records),
    impoundDays: num(r.impound_days), workshopDays: num(r.workshop_days),
  }));
  const today = todayInSast();
  const agrVehicle = new Map((agrs.data ?? []).map((a) => [a.id as string, a.vehicle_id as string]));
  const closedDebtByVehicle = new Map<string, number>();
  for (const d of debts.data ?? []) {
    const vid = agrVehicle.get(d.agreement_id as string);
    if (vid) closedDebtByVehicle.set(vid, (closedDebtByVehicle.get(vid) ?? 0) + num(d.amount));
  }
  // A missing car is neither in the workshop nor impounded, so its days off the road run from when it was marked missing.
  const missingDaysByVehicle = new Map<string, number>();
  for (const v of vprof.data ?? []) {
    if (v.status !== "missing" || !v.status_changed_at) continue;
    const since = new Date(new Date(v.status_changed_at as string).getTime() + 2 * 3600_000).toISOString().slice(0, 10);
    const from = since > range.from ? since : range.from;
    const to = today < range.to ? today : range.to;
    missingDaysByVehicle.set(v.vehicle_id as string, Math.max(0, daysBetween(from, to)));
  }
  for (const v of vehicles) {
    v.closedDebt = closedDebtByVehicle.get(v.vehicleId) ?? 0;
    v.missingDays = missingDaysByVehicle.get(v.vehicleId) ?? 0;
  }
  const rentalIds = new Set(vehicles.map((v) => v.vehicleId));
  const result = evaluateRentalVehicles({
    vehicles,
    items: ((items.data ?? []) as CostItemRow[]).map(mapCostItem).filter((i) => rentalIds.has(i.vehicleId)),
    incidents: ((incidents.data ?? []) as IncidentRpcRow[]).map(mapIncident),
    signals,
    range,
  });
  return { ...result, range };
}

export { daysBetween };
