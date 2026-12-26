/**
 * Incident domain types. Mirror supabase/migrations/00120_incidents.sql.
 * Money lives only in IncidentFinancials / IncidentQuote (follow-up tier).
 * Injury notes (POPIA s26) live only in IncidentInjury (admin / owner only).
 */

export type IncidentStatus =
  | "draft"
  | "reported"
  | "police_reported"
  | "claim_lodged"
  | "assessed"
  | "repair_approved"
  | "in_repair"
  | "closed"
  | "no_claim";

/** Available on every plan. */
export const BASIC_INCIDENT_STATUSES = ["draft", "reported", "police_reported", "no_claim"] as const satisfies readonly IncidentStatus[];
/** Admin / manager only, Growth and Scale (module "maintenance"). */
export const FOLLOWUP_INCIDENT_STATUSES = ["claim_lodged", "assessed", "repair_approved", "in_repair", "closed"] as const satisfies readonly IncidentStatus[];

export function isFollowupStatus(s: IncidentStatus): boolean {
  return (FOLLOWUP_INCIDENT_STATUSES as readonly string[]).includes(s);
}

export const DAMAGE_AREAS = ["front", "rear", "left", "right", "roof", "glass", "lights", "wheels", "interior"] as const;
export type DamageArea = (typeof DAMAGE_AREAS)[number];
export type DamageLevel = "ok" | "damaged" | "severe";
export type DamageChecklist = Record<DamageArea, DamageLevel>;

export const PHOTO_TAGS = [
  "scene_wide",
  "scene_close",
  "own_damage",
  "other_vehicle",
  "other_plate_disc",
  "other_driver_licence",
  "own_reg_disc",
  "skid_marks",
  "road_signs_defects",
  "police_report_copy",
  "sketch_photo",
  "tow_pre_pickup",
  "damage_area",
  "other",
] as const;
export type PhotoTag = (typeof PHOTO_TAGS)[number];

export type PoliceRefType = "AR" | "CAS" | "CRN";
export type PoliceReportChannel = "police_station" | "traffic_office" | "at_scene" | "online_natis";

export type PartyKind = "other_driver" | "other_owner" | "passenger" | "witness" | "pedestrian";
export type PersonRole = "driver" | "own_passenger" | "other_driver" | "other_passenger" | "pedestrian" | "other";
export type ClaimOutcome = "pending" | "approved" | "rejected" | "settled" | "no_claim";
export type IncidentEventType =
  | "created"
  | "submitted"
  | "police_updated"
  | "status_changed"
  | "off_road_updated"
  | "claim_updated"
  | "locked"
  | "unlocked"
  | "note_added";

export const DEFAULT_DAMAGE_CHECKLIST: DamageChecklist = {
  front: "ok",
  rear: "ok",
  left: "ok",
  right: "ok",
  roof: "ok",
  glass: "ok",
  lights: "ok",
  wheels: "ok",
  interior: "ok",
};

/** No money, no injury notes. */
export type Incident = {
  id: string;
  organisation_id: string;
  reference_code: string;
  driver_id: string | null;
  vehicle_id: string;
  trip_id: string | null;
  reported_by: string;
  occurred_at: string;
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  location_address: string | null;
  description: string;
  weather_conditions: string | null;
  road_surface: string | null;
  vehicle_driveable: boolean;
  damage_checklist: DamageChecklist;
  tow_company: string | null;
  tow_truck_reg: string | null;
  tow_driver_name: string | null;
  passenger_count: number;
  any_injury: boolean;
  any_fatality: boolean;
  police_reported: boolean;
  police_reported_at_scene: boolean;
  police_attended_scene: boolean;
  police_report_channel: PoliceReportChannel | null;
  police_station_name: string | null;
  police_station_lat: number | null;
  police_station_lon: number | null;
  police_ref_type: PoliceRefType | null;
  police_ref_number: string | null;
  police_officer_name: string | null;
  police_reported_at: string | null;
  police_legal_deadline_at: string;
  police_nudge_deadline_at: string;
  status: IncidentStatus;
  locked_by_admin: boolean;
  off_road_from: string | null;
  off_road_to: string | null;
  downtime_days: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type IncidentParty = {
  id: string;
  organisation_id: string;
  incident_id: string;
  party_kind: PartyKind;
  full_name: string;
  id_number: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  is_passenger: boolean;
  owner_name: string | null;
  owner_contact: string | null;
  vehicle_reg: string | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_colour: string | null;
  insurer_name: string | null;
  policy_number: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** POPIA s26 special personal information: short_note is at most 300 characters. */
export const INJURY_NOTE_MAX = 300;
export type IncidentInjury = {
  id: string;
  organisation_id: string;
  incident_id: string;
  party_id: string | null;
  person_role: PersonRole;
  person_label: string;
  injured: boolean;
  fatal: boolean;
  taken_to_hospital: boolean;
  hospital_name: string | null;
  short_note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type IncidentPhoto = {
  id: string;
  organisation_id: string;
  incident_id: string;
  tag: PhotoTag;
  damage_area: DamageArea | null;
  storage_path: string;
  mime_type: string;
  file_size: number;
  caption: string | null;
  uploaded_by: string;
  created_at: string;
};

export type IncidentFinancials = {
  incident_id: string;
  organisation_id: string;
  insurer_name: string | null;
  policy_number: string | null;
  claim_number: string | null;
  claim_lodged_at: string | null;
  claim_outcome: ClaimOutcome | null;
  excess_amount: number | null;
  excess_paid: boolean;
  excess_paid_at: string | null;
  claim_amount: number | null;
  settlement_amount: number | null;
  third_party_recovery_amount: number | null;
  assessor_name: string | null;
  assessment_date: string | null;
  repair_approved_at: string | null;
  chosen_supplier_id: string | null;
  workshop_bill_id: string | null;
  currency: "ZAR";
  notes: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

export type IncidentQuote = {
  id: string;
  organisation_id: string;
  incident_id: string;
  supplier_id: string | null;
  workshop_name: string;
  quote_reference: string | null;
  amount_incl: number;
  currency: "ZAR";
  quote_date: string | null;
  is_chosen: boolean;
  attachment_path: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type IncidentEvent = {
  id: string;
  organisation_id: string;
  incident_id: string;
  event_type: IncidentEventType;
  actor_id: string | null;
  from_status: IncidentStatus | null;
  to_status: IncidentStatus | null;
  note: string | null;
  created_at: string;
};

export type NearestSapsStation = {
  name: string;
  lat: number;
  lon: number;
  /** Straight-line distance in km, one decimal. Not a driving distance. */
  distanceKm: number;
  directionsUrl: string;
  phone: string | null;
  address: string | null;
  emergencyFallback: "10111";
};
