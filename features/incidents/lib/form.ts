import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";

import { computePoliceDeadlines, formatSastDateTime } from "@/lib/incidents/deadline";
import {
  DEFAULT_DAMAGE_CHECKLIST,
  INJURY_NOTE_MAX,
  type DamageArea,
  type DamageChecklist,
  type DamageLevel,
  type Incident,
  type IncidentStatus,
  type NearestSapsStation,
  type PersonRole,
  type PoliceRefType,
  type PoliceReportChannel,
  type PhotoTag,
} from "@/lib/incidents/types";
import type { CreateIncidentInput, InjuryInput, PartyInput } from "@/services/incidents.service";

dayjs.extend(utc);
dayjs.extend(timezone);
const TZ = "Africa/Johannesburg";

export const DAMAGE_AREA_LABELS: Record<DamageArea, string> = {
  front: "Front",
  rear: "Rear",
  left: "Left",
  right: "Right",
  roof: "Roof",
  glass: "Glass",
  lights: "Lights",
  wheels: "Wheels",
  interior: "Interior",
};
export const DAMAGE_LEVELS: { value: DamageLevel; label: string }[] = [
  { value: "ok", label: "OK" },
  { value: "damaged", label: "Damaged" },
  { value: "severe", label: "Severe" },
];

export const PHOTO_TAG_LABELS: Record<PhotoTag, string> = {
  scene_wide: "Scene (wide)",
  scene_close: "Scene (close)",
  own_damage: "Own vehicle damage",
  other_vehicle: "Other vehicle",
  other_plate_disc: "Other plate and licence disc",
  other_driver_licence: "Other driver's licence",
  own_reg_disc: "Own registration and licence disc",
  skid_marks: "Skid marks",
  road_signs_defects: "Road signs or defects",
  police_report_copy: "Police report copy",
  sketch_photo: "Sketch photo",
  tow_pre_pickup: "Before tow pickup",
  damage_area: "Specific damage area",
  other: "Other",
};

export const STATUS_LABELS: Record<IncidentStatus, string> = {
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

export const CHANNEL_LABELS: Record<PoliceReportChannel, string> = {
  police_station: "Police station",
  traffic_office: "Traffic office",
  at_scene: "At the scene",
  online_natis: "Online NaTIS",
};

export const PERSON_ROLE_LABELS: Record<PersonRole, string> = {
  driver: "Our driver",
  own_passenger: "Our passenger",
  other_driver: "Other driver",
  other_passenger: "Other passenger",
  pedestrian: "Pedestrian",
  other: "Other",
};

export type OtherPartyDraft = {
  key: string;
  full_name: string;
  id_number: string;
  phone: string;
  email: string;
  address: string;
  owner_name: string;
  owner_contact: string;
  vehicle_reg: string;
  vehicle_make: string;
  vehicle_model: string;
  vehicle_colour: string;
  insurer_name: string;
  policy_number: string;
};
export type PersonDraft = { key: string; full_name: string; phone: string; is_passenger: boolean };
export type InjuryDraft = {
  key: string;
  person_role: PersonRole;
  person_label: string;
  taken_to_hospital: boolean;
  hospital_name: string;
  short_note: string;
};

export type IncidentFormState = {
  date: string; // YYYY-MM-DD, SAST
  time: string; // HH:mm, SAST
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  location_address: string;
  vehicle_id: string;
  trip_id: string;
  description: string;
  weather_conditions: string;
  road_surface: string;
  vehicle_driveable: boolean;
  damage_checklist: DamageChecklist;
  tow_company: string;
  tow_truck_reg: string;
  tow_driver_name: string;
  passenger_count: number;
  any_injury: boolean;
  any_fatality: boolean;
  police_reported: boolean;
  police_attended_scene: boolean;
  police_report_channel: PoliceReportChannel | "";
  police_station_name: string;
  police_station_lat: number | null;
  police_station_lon: number | null;
  police_ref_type: PoliceRefType | "";
  police_ref_number: string;
  police_officer_name: string;
  police_reported_date: string;
  police_reported_time: string;
};

export function sastNowParts(now: Date = new Date()): { date: string; time: string } {
  const d = dayjs(now).tz(TZ);
  return { date: d.format("YYYY-MM-DD"), time: d.format("HH:mm") };
}

/** SAST date + HH:mm to an ISO instant. */
export function sastToIso(date: string, time: string): string {
  return dayjs.tz(`${date} ${time}`, "YYYY-MM-DD HH:mm", TZ).toISOString();
}

export function isoToSastParts(iso: string): { date: string; time: string } {
  return sastNowParts(new Date(iso));
}

export function emptyForm(now: Date = new Date()): IncidentFormState {
  const { date, time } = sastNowParts(now);
  return {
    date,
    time,
    latitude: null,
    longitude: null,
    location_accuracy_m: null,
    location_address: "",
    vehicle_id: "",
    trip_id: "",
    description: "",
    weather_conditions: "",
    road_surface: "",
    vehicle_driveable: true,
    damage_checklist: { ...DEFAULT_DAMAGE_CHECKLIST },
    tow_company: "",
    tow_truck_reg: "",
    tow_driver_name: "",
    passenger_count: 0,
    any_injury: false,
    any_fatality: false,
    police_reported: false,
    police_attended_scene: false,
    police_report_channel: "",
    police_station_name: "",
    police_station_lat: null,
    police_station_lon: null,
    police_ref_type: "",
    police_ref_number: "",
    police_officer_name: "",
    police_reported_date: date,
    police_reported_time: time,
  };
}

export function formFromIncident(i: Incident): IncidentFormState {
  const when = isoToSastParts(i.occurred_at);
  const pol = i.police_reported_at ? isoToSastParts(i.police_reported_at) : when;
  return {
    date: when.date,
    time: when.time,
    latitude: i.latitude,
    longitude: i.longitude,
    location_accuracy_m: i.location_accuracy_m,
    location_address: i.location_address ?? "",
    vehicle_id: i.vehicle_id,
    trip_id: i.trip_id ?? "",
    description: i.description,
    weather_conditions: i.weather_conditions ?? "",
    road_surface: i.road_surface ?? "",
    vehicle_driveable: i.vehicle_driveable,
    damage_checklist: { ...DEFAULT_DAMAGE_CHECKLIST, ...i.damage_checklist },
    tow_company: i.tow_company ?? "",
    tow_truck_reg: i.tow_truck_reg ?? "",
    tow_driver_name: i.tow_driver_name ?? "",
    passenger_count: i.passenger_count,
    any_injury: i.any_injury,
    any_fatality: i.any_fatality,
    police_reported: i.police_reported,
    police_attended_scene: i.police_attended_scene,
    police_report_channel: i.police_report_channel ?? "",
    police_station_name: i.police_station_name ?? "",
    police_station_lat: i.police_station_lat,
    police_station_lon: i.police_station_lon,
    police_ref_type: i.police_ref_type ?? "",
    police_ref_number: i.police_ref_number ?? "",
    police_officer_name: i.police_officer_name ?? "",
    police_reported_date: pol.date,
    police_reported_time: pol.time,
  };
}

const nz = (s: string) => (s.trim() ? s.trim() : null);

/** Drivers only ever write operational columns: no money, no deadlines (the DB computes them). */
export function buildIncidentInput(
  f: IncidentFormState,
  ctx: { organisationId: string; driverId: string | null; submit: boolean }
): CreateIncidentInput {
  const policeAtScene = f.police_report_channel === "at_scene";
  const status: IncidentStatus = !ctx.submit ? "draft" : f.police_reported ? "police_reported" : "reported";
  return {
    organisation_id: ctx.organisationId,
    vehicle_id: f.vehicle_id,
    description: f.description.trim(),
    driver_id: ctx.driverId,
    trip_id: f.trip_id || null,
    occurred_at: sastToIso(f.date, f.time),
    latitude: f.latitude,
    longitude: f.longitude,
    location_accuracy_m: f.location_accuracy_m,
    location_address: nz(f.location_address),
    weather_conditions: nz(f.weather_conditions),
    road_surface: nz(f.road_surface),
    vehicle_driveable: f.vehicle_driveable,
    damage_checklist: f.damage_checklist,
    tow_company: nz(f.tow_company),
    tow_truck_reg: nz(f.tow_truck_reg),
    tow_driver_name: nz(f.tow_driver_name),
    passenger_count: Math.max(0, Math.floor(f.passenger_count) || 0),
    any_injury: f.any_injury || f.any_fatality,
    any_fatality: f.any_fatality,
    police_reported: f.police_reported,
    police_reported_at_scene: f.police_reported && policeAtScene,
    status,
  };
}

/** Police columns written on update (separate from create so the form can add them later). */
export function buildPoliceFields(f: IncidentFormState) {
  if (!f.police_reported) {
    return {
      police_reported: false,
      police_reported_at_scene: false,
      police_attended_scene: f.police_attended_scene,
      police_report_channel: null,
      police_station_name: nz(f.police_station_name),
      police_station_lat: f.police_station_lat,
      police_station_lon: f.police_station_lon,
      police_ref_type: null,
      police_ref_number: null,
      police_officer_name: null,
      police_reported_at: null,
    };
  }
  return {
    police_reported: true,
    police_reported_at_scene: f.police_report_channel === "at_scene",
    police_attended_scene: f.police_attended_scene,
    police_report_channel: f.police_report_channel || null,
    police_station_name: nz(f.police_station_name),
    police_station_lat: f.police_station_name ? f.police_station_lat : null,
    police_station_lon: f.police_station_name ? f.police_station_lon : null,
    police_ref_type: f.police_ref_type || null,
    police_ref_number: nz(f.police_ref_number),
    police_officer_name: nz(f.police_officer_name),
    police_reported_at: sastToIso(f.police_reported_date, f.police_reported_time),
  };
}

export function validateForSubmit(f: IncidentFormState): string[] {
  const errors: string[] = [];
  if (!f.vehicle_id) errors.push("Choose the vehicle.");
  if (!f.description.trim()) errors.push("Describe what happened.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date) || !/^\d{2}:\d{2}$/.test(f.time)) errors.push("Enter the date (DD/MM/YYYY) and time (HH:mm).");
  if (f.police_reported && !f.police_report_channel) errors.push("Say how it was reported to the police.");
  return errors;
}

export function validateInjury(d: InjuryDraft): string | null {
  if (!d.person_label.trim()) return "Name or describe the injured person.";
  if (d.short_note.length > INJURY_NOTE_MAX) return `Keep the injury note to ${INJURY_NOTE_MAX} characters.`;
  return null;
}

export const newKey = () => Math.random().toString(36).slice(2, 10);

export const emptyOtherParty = (): OtherPartyDraft => ({
  key: newKey(), full_name: "", id_number: "", phone: "", email: "", address: "", owner_name: "", owner_contact: "",
  vehicle_reg: "", vehicle_make: "", vehicle_model: "", vehicle_colour: "", insurer_name: "", policy_number: "",
});
export const emptyPerson = (): PersonDraft => ({ key: newKey(), full_name: "", phone: "", is_passenger: false });
export const emptyInjury = (): InjuryDraft => ({ key: newKey(), person_role: "driver", person_label: "", taken_to_hospital: false, hospital_name: "", short_note: "" });

const n = (s: string) => (s.trim() ? s.trim() : null);

export function otherPartyToInput(p: OtherPartyDraft): Partial<PartyInput> & Pick<PartyInput, "party_kind" | "full_name"> {
  return {
    party_kind: "other_driver",
    full_name: p.full_name.trim(),
    id_number: n(p.id_number), phone: n(p.phone), email: n(p.email), address: n(p.address),
    owner_name: n(p.owner_name), owner_contact: n(p.owner_contact),
    vehicle_reg: n(p.vehicle_reg), vehicle_make: n(p.vehicle_make), vehicle_model: n(p.vehicle_model), vehicle_colour: n(p.vehicle_colour),
    insurer_name: n(p.insurer_name), policy_number: n(p.policy_number),
    is_passenger: false,
  };
}
export function passengerToInput(p: PersonDraft): Partial<PartyInput> & Pick<PartyInput, "party_kind" | "full_name"> {
  return { party_kind: "passenger", full_name: p.full_name.trim(), phone: n(p.phone), is_passenger: true };
}
export function witnessToInput(p: PersonDraft): Partial<PartyInput> & Pick<PartyInput, "party_kind" | "full_name"> {
  return { party_kind: "witness", full_name: p.full_name.trim(), phone: n(p.phone), is_passenger: p.is_passenger };
}
export function injuryToInput(d: InjuryDraft): InjuryInput {
  return {
    person_role: d.person_role,
    person_label: d.person_label.trim(),
    injured: true,
    taken_to_hospital: d.taken_to_hospital,
    hospital_name: d.taken_to_hospital ? n(d.hospital_name) : null,
    short_note: n(d.short_note),
  };
}

/** Prefills the police station fields from a tapped nearest-station card. */
export function applyStation(f: IncidentFormState, s: Pick<NearestSapsStation, "name" | "lat" | "lon">): IncidentFormState {
  return { ...f, police_station_name: s.name, police_station_lat: s.lat, police_station_lon: s.lon };
}

/** A driver may edit an own report only while it is unlocked and still basic-tier. */
export function isDriverEditable(i: Pick<Incident, "locked_by_admin" | "status">): boolean {
  return !i.locked_by_admin && (i.status === "draft" || i.status === "reported" || i.status === "police_reported");
}

export type DeadlineView = {
  tone: "ok" | "soon" | "overdue";
  label: string;
  legalLabel: string;
  nudgeLabel: string;
  rule: string;
  hoursRemaining: number;
};

/** Live police deadline for the banner and list badge. */
export function deadlineView(
  i: { occurredAt: string; anyInjuryOrFatality: boolean; reportedAtScene: boolean; policeReported: boolean },
  now: Date = new Date()
): DeadlineView {
  const d = computePoliceDeadlines({
    occurredAt: i.occurredAt,
    anyInjuryOrFatality: i.anyInjuryOrFatality,
    reportedAtScene: i.reportedAtScene,
    policeReported: i.policeReported,
    now,
  });
  const legalLabel = formatSastDateTime(d.legalDeadlineAt);
  const nudgeLabel = formatSastDateTime(d.nudgeDeadlineAt);
  const hrs = Math.abs(d.hoursRemaining);
  const span = hrs >= 48 ? `${Math.round(hrs / 24)} days` : hrs >= 1 ? `${Math.floor(hrs)} h` : `${Math.max(1, Math.round(hrs * 60))} min`;
  if (i.policeReported || i.reportedAtScene) {
    return { tone: "ok", label: "Reported to police", legalLabel, nudgeLabel, rule: d.ruleLabel, hoursRemaining: d.hoursRemaining };
  }
  if (d.isOverdue) return { tone: "overdue", label: `Police report overdue by ${span}`, legalLabel, nudgeLabel, rule: d.ruleLabel, hoursRemaining: d.hoursRemaining };
  return { tone: d.isDueSoon ? "soon" : "ok", label: `Police report due in ${span}`, legalLabel, nudgeLabel, rule: d.ruleLabel, hoursRemaining: d.hoursRemaining };
}

type TripLike = { id: string; status: string; planned_start: string; trip_assignments?: Array<{ vehicle_id: string | null; released_at: string | null }> | null };

/** Staff trips are en_route_*; other trips are in_progress. */
const ACTIVE_TRIP_STATUSES = ["in_progress", "en_route_pickup", "en_route_company"];

const activeVehicle = (t: TripLike | null | undefined) => t?.trip_assignments?.find((a) => !a.released_at && a.vehicle_id)?.vehicle_id ?? "";

/**
 * Trips for the incident form. In-progress trip first (link the trip and its vehicle). Failing that,
 * the driver's next trip TODAY (SAST): its vehicle may pre-fill, but the trip is not linked.
 */
export function pickIncidentTrip(trips: TripLike[], todayIso: string, now: Date = new Date()) {
  const inProgress = trips.find((t) => ACTIVE_TRIP_STATUSES.includes(t.status)) ?? null;
  const today = trips
    .filter((t) => isoToSastParts(t.planned_start).date === todayIso && t.status !== "completed" && t.status !== "cancelled" && !ACTIVE_TRIP_STATUSES.includes(t.status))
    .sort((a, b) => a.planned_start.localeCompare(b.planned_start));
  const upcoming = today.find((t) => new Date(t.planned_start).getTime() >= now.getTime()) ?? today[0] ?? null;
  return {
    activeTripId: inProgress?.id ?? "",
    activeVehicleId: activeVehicle(inProgress),
    nextTripVehicleId: activeVehicle(upcoming),
  };
}

/** Vehicle priority: in-progress trip, then standing assignment, then next trip today. Order-independent of query timing. */
export function resolveIncidentVehicle(p: { activeVehicleId: string; assignedVehicleId: string; nextTripVehicleId: string }): string {
  return p.activeVehicleId || p.assignedVehicleId || p.nextTripVehicleId || "";
}
