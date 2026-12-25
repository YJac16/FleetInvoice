import type { IncidentAccess } from "@/lib/incidents/access";
import {
  BASIC_INCIDENT_STATUSES,
  FOLLOWUP_INCIDENT_STATUSES,
  type Incident,
  type IncidentStatus,
} from "@/lib/incidents/types";

const HOUR = 3600_000;
const CLOSED: readonly IncidentStatus[] = ["closed", "no_claim"];
const CLAIM_OPEN: readonly IncidentStatus[] = ["claim_lodged", "assessed", "repair_approved", "in_repair"];

export type OfficeRole = "organisation_admin" | "manager" | "dispatcher" | "supervisor" | "driver" | string | null | undefined;

/** What the signed-in office user may do. Mirrors the 00120 policies and triggers. */
export type OfficeCapabilities = {
  /** Edit basic and police fields, add parties, photos and notes (admin, manager, dispatcher, owner). */
  edit: boolean;
  /** Lock/unlock for the driver (admin, manager, owner; the DB trigger enforces it too). */
  lock: boolean;
  /** Set follow-up statuses and off-road dates (admin, manager, owner AND Growth/Scale). */
  followupStatus: boolean;
  /** POPIA s26 injury details. */
  injuries: boolean;
  readOnly: boolean;
};

export function officeCapabilities(role: OfficeRole, isPlatformOwner: boolean, access: IncidentAccess): OfficeCapabilities {
  const adminOrManager = isPlatformOwner || role === "organisation_admin" || role === "manager";
  const edit = access.manage;
  return {
    edit,
    lock: adminOrManager && access.view,
    followupStatus: adminOrManager && access.followup,
    injuries: access.injuries && (isPlatformOwner || role === "organisation_admin"),
    readOnly: !edit,
  };
}

export type PoliceFilter = "all" | "unreported" | "overdue" | "due24";
export type StatusFilter = "all" | "open" | IncidentStatus;

export function statusFilterOptions(followupAvailable: boolean): { value: StatusFilter; label: string }[] {
  const labels: Record<IncidentStatus, string> = {
    draft: "Draft",
    reported: "Reported",
    police_reported: "Police reported",
    claim_lodged: "Claim lodged",
    assessed: "Assessed",
    repair_approved: "Repair approved",
    in_repair: "In repair",
    closed: "Closed",
    no_claim: "No claim",
  };
  const order: IncidentStatus[] = ["draft", "reported", "police_reported", "claim_lodged", "assessed", "repair_approved", "in_repair", "closed", "no_claim"];
  return [
    { value: "all", label: "All" },
    { value: "open", label: "Open" },
    ...order
      .filter((s) => followupAvailable || !(FOLLOWUP_INCIDENT_STATUSES as readonly string[]).includes(s))
      .map((s) => ({ value: s as StatusFilter, label: labels[s] })),
  ];
}

export function isOpen(i: Pick<Incident, "status">): boolean {
  return !CLOSED.includes(i.status);
}

export type PoliceState = { tone: "ok" | "soon" | "overdue"; label: string; unreported: boolean; overdue: boolean; due24: boolean; nudge: string | null };

function span(ms: number): string {
  const h = Math.abs(ms) / HOUR;
  if (h >= 48) return `${Math.round(h / 24)} days`;
  if (h >= 1) return `${Math.floor(h)} h`;
  return `${Math.max(1, Math.round(h * 60))} min`;
}

/** Police status and countdown from the stored deadlines (the database computes them). */
export function policeState(i: Pick<Incident, "police_reported" | "police_reported_at_scene" | "police_legal_deadline_at" | "police_nudge_deadline_at">, now: Date = new Date()): PoliceState {
  if (i.police_reported || i.police_reported_at_scene) {
    return { tone: "ok", label: "Reported to police", unreported: false, overdue: false, due24: false, nudge: null };
  }
  const legal = new Date(i.police_legal_deadline_at).getTime() - now.getTime();
  const nudge = new Date(i.police_nudge_deadline_at).getTime() - now.getTime();
  const overdue = legal < 0;
  const due24 = !overdue && legal <= 24 * HOUR;
  return {
    tone: overdue ? "overdue" : due24 ? "soon" : "ok",
    label: overdue ? `Police report overdue by ${span(legal)}` : `Police report due in ${span(legal)}`,
    unreported: true,
    overdue,
    due24,
    nudge: nudge >= 0 ? `24 h nudge in ${span(nudge)}` : `24 h nudge passed ${span(nudge)} ago`,
  };
}

export function isOffRoad(i: Pick<Incident, "off_road_from" | "off_road_to">, todayIso: string): boolean {
  return Boolean(i.off_road_from) && i.off_road_from! <= todayIso && (!i.off_road_to || i.off_road_to >= todayIso);
}

export type DriveState = { kind: "off_road" | "not_driveable" | "driveable"; label: string };
export function driveState(i: Pick<Incident, "vehicle_driveable" | "off_road_from" | "off_road_to">, todayIso: string): DriveState {
  if (isOffRoad(i, todayIso)) return { kind: "off_road", label: "Off road" };
  if (!i.vehicle_driveable) return { kind: "not_driveable", label: "Not driveable" };
  return { kind: "driveable", label: "Driveable" };
}

export type Kpis = { open: number; policeDue: number; policeOverdue: number; offRoad: number; openClaims: number };

export function computeKpis(incidents: Incident[], todayIso: string, now: Date = new Date()): Kpis {
  const vehiclesOff = new Set<string>();
  let policeDue = 0;
  let policeOverdue = 0;
  let open = 0;
  let openClaims = 0;
  for (const i of incidents) {
    if (isOpen(i)) open++;
    const p = policeState(i, now);
    if (p.overdue) policeOverdue++;
    else if (p.due24) policeDue++;
    if (isOffRoad(i, todayIso)) vehiclesOff.add(i.vehicle_id);
    if (CLAIM_OPEN.includes(i.status)) openClaims++;
  }
  return { open, policeDue, policeOverdue, offRoad: vehiclesOff.size, openClaims };
}

export type ListFilters = { status: StatusFilter; vehicleId: string; police: PoliceFilter; search: string };
export const DEFAULT_FILTERS: ListFilters = { status: "all", vehicleId: "", police: "all", search: "" };

export function filterIncidents(
  list: Incident[],
  f: ListFilters,
  lookup: { driverName: (id: string | null) => string; vehicleReg: (id: string) => string },
  now: Date = new Date()
): Incident[] {
  const q = f.search.trim().toLowerCase();
  return list.filter((i) => {
    if (f.status === "open" ? !isOpen(i) : f.status !== "all" && i.status !== f.status) return false;
    if (f.vehicleId && i.vehicle_id !== f.vehicleId) return false;
    if (f.police !== "all") {
      const p = policeState(i, now);
      if (f.police === "unreported" && !p.unreported) return false;
      if (f.police === "overdue" && !p.overdue) return false;
      if (f.police === "due24" && !p.due24) return false;
    }
    if (q) {
      const hay = [i.reference_code, lookup.driverName(i.driver_id), lookup.vehicleReg(i.vehicle_id), i.police_station_name, i.police_ref_number, i.police_ref_number ? `${i.police_ref_type ?? ""} ${i.police_ref_number}` : null]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Statuses a dispatcher or a Starter org must never set. */
export function allowedStatusTargets(cap: OfficeCapabilities): IncidentStatus[] {
  return cap.followupStatus ? [...BASIC_INCIDENT_STATUSES, ...FOLLOWUP_INCIDENT_STATUSES] : [...BASIC_INCIDENT_STATUSES];
}

export function googleMapsPointUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps?q=${lat},${lon}`;
}
