import { createClient } from "@/lib/supabase/client";
import type { IncidentAccess } from "@/lib/incidents/access";
import {
  INJURY_NOTE_MAX,
  type DamageChecklist,
  type Incident,
  type IncidentEvent,
  type IncidentFinancials,
  type IncidentInjury,
  type IncidentPhoto,
  type IncidentParty,
  type IncidentQuote,
  type IncidentStatus,
  type PersonRole,
  type PhotoTag,
} from "@/lib/incidents/types";

export const INCIDENT_PHOTO_BUCKET = "incident-photos";
export const INCIDENT_QUOTE_BUCKET = "incident-quotes";

const PHOTO_MIME = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"];
const QUOTE_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MAX_FILE = 10 * 1024 * 1024;
const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
};

/** <orgId>/<userId>/<file>, the same shape as the 00107 fuel-slips path. */
export function incidentFilePath(organisationId: string, userId: string, mime: string, id: string = crypto.randomUUID()): string {
  const ext = EXT[mime];
  if (!ext) throw new Error("Unsupported file type");
  return `${organisationId}/${userId}/${id}.${ext}`;
}

async function currentUserId(): Promise<string> {
  const { data } = await createClient().auth.getUser();
  if (!data.user) throw new Error("Not signed in");
  return data.user.id;
}

/* ------------------------------ incidents ------------------------------ */

export type ListIncidentsOptions = { status?: IncidentStatus; vehicleId?: string; driverId?: string; limit?: number };

/** Operational columns only: no money, no injury notes. */
export async function listIncidents(organisationId: string, options: ListIncidentsOptions = {}): Promise<Incident[]> {
  let q = createClient()
    .from("incidents")
    .select("*")
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .order("occurred_at", { ascending: false })
    .limit(options.limit ?? 200);
  if (options.status) q = q.eq("status", options.status);
  if (options.vehicleId) q = q.eq("vehicle_id", options.vehicleId);
  if (options.driverId) q = q.eq("driver_id", options.driverId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as Incident[];
}

export type IncidentDetail = {
  incident: Incident;
  parties: IncidentParty[];
  photos: IncidentPhoto[];
  events: IncidentEvent[];
  /** null = not loaded (no access), never an empty stand-in. */
  injuries: IncidentInjury[] | null;
  financials: IncidentFinancials | null;
  quotes: IncidentQuote[] | null;
};

/**
 * Loads one incident. incident_financials and incident_quotes are queried only
 * when access.followup; incident_injuries only when access.injuries.
 */
export async function getIncidentDetail(organisationId: string, incidentId: string, access: IncidentAccess): Promise<IncidentDetail | null> {
  const supabase = createClient();
  const { data: incident, error } = await supabase
    .from("incidents")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("id", incidentId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!incident) return null;

  async function child<T>(table: string): Promise<T[]> {
    const { data, error: e } = await supabase
      .from(table)
      .select("*")
      .eq("organisation_id", organisationId)
      .eq("incident_id", incidentId)
      .order("created_at", { ascending: true });
    if (e) throw e;
    return (data ?? []) as T[];
  }

  const [parties, photos, events, injuries, financials, quotes] = await Promise.all([
    child<IncidentParty>("incident_parties"),
    child<IncidentPhoto>("incident_photos"),
    child<IncidentEvent>("incident_events"),
    access.injuries ? child<IncidentInjury>("incident_injuries") : Promise.resolve(null),
    access.followup ? getIncidentFinancials(organisationId, incidentId, access) : Promise.resolve(null),
    access.followup ? listIncidentQuotes(organisationId, incidentId, access) : Promise.resolve(null),
  ]);
  return { incident: incident as Incident, parties, photos, events, injuries, financials, quotes };
}

export type CreateIncidentInput = {
  organisation_id: string;
  vehicle_id: string;
  description: string;
  reported_by?: string;
  driver_id?: string | null;
  trip_id?: string | null;
  occurred_at?: string;
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_address?: string | null;
  weather_conditions?: string | null;
  road_surface?: string | null;
  vehicle_driveable?: boolean;
  damage_checklist?: DamageChecklist;
  tow_company?: string | null;
  tow_truck_reg?: string | null;
  tow_driver_name?: string | null;
  passenger_count?: number;
  any_injury?: boolean;
  any_fatality?: boolean;
  police_reported?: boolean;
  police_reported_at_scene?: boolean;
  status?: IncidentStatus;
};

/** The database fills reference_code and both police deadlines; send neither. */
export async function createIncident(input: CreateIncidentInput): Promise<Incident> {
  const reported_by = input.reported_by ?? (await currentUserId());
  const { data, error } = await createClient()
    .from("incidents")
    .insert({ ...input, reported_by })
    .select("*")
    .single();
  if (error) throw error;
  return data as Incident;
}

export type UpdateIncidentPatch = Partial<
  Omit<Incident, "id" | "organisation_id" | "reference_code" | "reported_by" | "police_legal_deadline_at" | "police_nudge_deadline_at" | "downtime_days" | "created_at" | "updated_at" | "deleted_at">
>;

export async function updateIncident(organisationId: string, incidentId: string, patch: UpdateIncidentPatch): Promise<Incident> {
  const { data, error } = await createClient()
    .from("incidents")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("organisation_id", organisationId)
    .eq("id", incidentId)
    .select("*")
    .single();
  if (error) throw error;
  return data as Incident;
}

/* -------------------------------- parties ------------------------------- */

export type PartyInput = Omit<IncidentParty, "id" | "organisation_id" | "incident_id" | "created_by" | "created_at" | "updated_at">;

export async function addIncidentParty(organisationId: string, incidentId: string, party: Partial<PartyInput> & Pick<PartyInput, "party_kind" | "full_name">): Promise<IncidentParty> {
  const { data, error } = await createClient()
    .from("incident_parties")
    .insert({ ...party, organisation_id: organisationId, incident_id: incidentId, created_by: await currentUserId() })
    .select("*")
    .single();
  if (error) throw error;
  return data as IncidentParty;
}

export async function deleteIncidentParty(organisationId: string, partyId: string): Promise<void> {
  const { error } = await createClient().from("incident_parties").delete().eq("organisation_id", organisationId).eq("id", partyId);
  if (error) throw error;
}

/* ------------------------------- injuries ------------------------------- */

export type InjuryInput = {
  person_role: PersonRole;
  person_label: string;
  injured?: boolean;
  fatal?: boolean;
  taken_to_hospital?: boolean;
  hospital_name?: string | null;
  short_note?: string | null;
  party_id?: string | null;
};

function checkInjury(input: InjuryInput) {
  if (input.short_note && input.short_note.length > INJURY_NOTE_MAX) {
    throw new Error(`Injury note must be ${INJURY_NOTE_MAX} characters or fewer`);
  }
}

/**
 * Scene capture (drivers too). Write-only: no read-back, because a driver may
 * insert injury rows on their own editable report but never read them.
 */
export async function insertIncidentInjury(organisationId: string, incidentId: string, input: InjuryInput): Promise<void> {
  checkInjury(input);
  const { error } = await createClient()
    .from("incident_injuries")
    .insert({ ...input, organisation_id: organisationId, incident_id: incidentId, created_by: await currentUserId() });
  if (error) throw error;
}

/** Organisation admin / platform owner only. */
export async function listIncidentInjuries(organisationId: string, incidentId: string, access: IncidentAccess): Promise<IncidentInjury[]> {
  if (!access.injuries) throw new Error("Not allowed to view injury details");
  const { data, error } = await createClient()
    .from("incident_injuries")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("incident_id", incidentId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as IncidentInjury[];
}

export async function updateIncidentInjury(organisationId: string, injuryId: string, patch: Partial<InjuryInput>, access: IncidentAccess): Promise<void> {
  if (!access.injuries) throw new Error("Not allowed to manage injury details");
  checkInjury(patch as InjuryInput);
  const { error } = await createClient()
    .from("incident_injuries")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("organisation_id", organisationId)
    .eq("id", injuryId);
  if (error) throw error;
}

export async function deleteIncidentInjury(organisationId: string, injuryId: string, access: IncidentAccess): Promise<void> {
  if (!access.injuries) throw new Error("Not allowed to manage injury details");
  const { error } = await createClient().from("incident_injuries").delete().eq("organisation_id", organisationId).eq("id", injuryId);
  if (error) throw error;
}

/* -------------------------------- photos -------------------------------- */

/** Uploads to the private incident-photos bucket and records the tagged row. */
export async function uploadIncidentPhoto(
  organisationId: string,
  incidentId: string,
  file: File,
  tag: PhotoTag,
  options: { damageArea?: IncidentPhoto["damage_area"]; caption?: string | null } = {}
): Promise<IncidentPhoto> {
  if (!PHOTO_MIME.includes(file.type)) throw new Error("Use a JPEG, PNG, WebP, HEIC or PDF file");
  if (file.size <= 0 || file.size > MAX_FILE) throw new Error("File must be 10 MB or smaller");
  const supabase = createClient();
  const userId = await currentUserId();
  const path = incidentFilePath(organisationId, userId, file.type);
  const up = await supabase.storage.from(INCIDENT_PHOTO_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (up.error) throw up.error;
  const { data, error } = await supabase
    .from("incident_photos")
    .insert({
      organisation_id: organisationId,
      incident_id: incidentId,
      tag,
      damage_area: tag === "damage_area" ? (options.damageArea ?? null) : null,
      storage_path: path,
      mime_type: file.type,
      file_size: file.size,
      caption: options.caption ?? null,
      uploaded_by: userId,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as IncidentPhoto;
}

export async function deleteIncidentPhotoRow(organisationId: string, photoId: string): Promise<void> {
  const { error } = await createClient().from("incident_photos").delete().eq("organisation_id", organisationId).eq("id", photoId);
  if (error) throw error;
}

/** Short-lived signed URL (private bucket). */
export async function signIncidentPhotoUrl(storagePath: string, expiresInSeconds = 600): Promise<string> {
  const { data, error } = await createClient().storage.from(INCIDENT_PHOTO_BUCKET).createSignedUrl(storagePath, expiresInSeconds);
  if (error) throw error;
  return data.signedUrl;
}

/* ------------------- follow-up: financials and quotes ------------------- */
// Money. Every function here refuses to run without access.followup, so a
// dispatcher, supervisor or driver (or a Starter/Core org) never queries these tables.

function requireFollowup(access: IncidentAccess) {
  if (!access.followup) throw new Error("Incident follow-up is not available for this role or plan");
}

export async function getIncidentFinancials(organisationId: string, incidentId: string, access: IncidentAccess): Promise<IncidentFinancials | null> {
  requireFollowup(access);
  const { data, error } = await createClient()
    .from("incident_financials")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("incident_id", incidentId)
    .maybeSingle();
  if (error) throw error;
  return (data as IncidentFinancials | null) ?? null;
}

export type FinancialsPatch = Partial<Omit<IncidentFinancials, "incident_id" | "organisation_id" | "currency" | "created_at" | "updated_at" | "updated_by">>;

export async function saveIncidentFinancials(organisationId: string, incidentId: string, patch: FinancialsPatch, access: IncidentAccess): Promise<IncidentFinancials> {
  requireFollowup(access);
  const { data, error } = await createClient()
    .from("incident_financials")
    .upsert(
      { ...patch, incident_id: incidentId, organisation_id: organisationId, currency: "ZAR", updated_by: await currentUserId(), updated_at: new Date().toISOString() },
      { onConflict: "incident_id" }
    )
    .select("*")
    .single();
  if (error) throw error;
  return data as IncidentFinancials;
}

export async function listIncidentQuotes(organisationId: string, incidentId: string, access: IncidentAccess): Promise<IncidentQuote[]> {
  requireFollowup(access);
  const { data, error } = await createClient()
    .from("incident_quotes")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("incident_id", incidentId)
    .order("amount_incl", { ascending: true });
  if (error) throw error;
  return (data ?? []) as IncidentQuote[];
}

export type QuoteInput = {
  workshop_name: string;
  amount_incl: number;
  supplier_id?: string | null;
  quote_reference?: string | null;
  quote_date?: string | null;
  is_chosen?: boolean;
  attachment_path?: string | null;
  notes?: string | null;
};

export async function addIncidentQuote(organisationId: string, incidentId: string, input: QuoteInput, access: IncidentAccess): Promise<IncidentQuote> {
  requireFollowup(access);
  const { data, error } = await createClient()
    .from("incident_quotes")
    .insert({ ...input, organisation_id: organisationId, incident_id: incidentId, currency: "ZAR", created_by: await currentUserId() })
    .select("*")
    .single();
  if (error) throw error;
  return data as IncidentQuote;
}

export async function updateIncidentQuote(organisationId: string, quoteId: string, patch: Partial<QuoteInput>, access: IncidentAccess): Promise<void> {
  requireFollowup(access);
  const { error } = await createClient()
    .from("incident_quotes")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("organisation_id", organisationId)
    .eq("id", quoteId);
  if (error) throw error;
}

export async function deleteIncidentQuote(organisationId: string, quoteId: string, access: IncidentAccess): Promise<void> {
  requireFollowup(access);
  const { error } = await createClient().from("incident_quotes").delete().eq("organisation_id", organisationId).eq("id", quoteId);
  if (error) throw error;
}

/** Uploads a repair-quote attachment to the private incident-quotes bucket; returns its path. */
export async function uploadIncidentQuoteFile(organisationId: string, file: File, access: IncidentAccess): Promise<string> {
  requireFollowup(access);
  if (!QUOTE_MIME.includes(file.type)) throw new Error("Use a PDF, JPEG, PNG or WebP file");
  if (file.size <= 0 || file.size > MAX_FILE) throw new Error("File must be 10 MB or smaller");
  const path = incidentFilePath(organisationId, await currentUserId(), file.type);
  const { error } = await createClient().storage.from(INCIDENT_QUOTE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}

export async function signIncidentQuoteUrl(storagePath: string, access: IncidentAccess, expiresInSeconds = 600): Promise<string> {
  requireFollowup(access);
  const { data, error } = await createClient().storage.from(INCIDENT_QUOTE_BUCKET).createSignedUrl(storagePath, expiresInSeconds);
  if (error) throw error;
  return data.signedUrl;
}

/* ------------------------------ driver helpers ------------------------------ */

/** The signed-in user's driver record in this organisation (null for non-drivers). */
export async function getMyDriverId(organisationId: string): Promise<string | null> {
  const supabase = createClient();
  const userId = await currentUserId();
  const { data, error } = await supabase
    .from("drivers")
    .select("id")
    .eq("organisation_id", organisationId)
    .eq("profile_id", userId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  return (data as { id: string } | null)?.id ?? null;
}

/** Timeline entry (created, submitted, police_updated ...). Never carries money or injury text. */
export async function addIncidentEvent(
  organisationId: string,
  incidentId: string,
  eventType: IncidentEvent["event_type"],
  options: { fromStatus?: IncidentStatus | null; toStatus?: IncidentStatus | null; note?: string | null } = {}
): Promise<void> {
  const { error } = await createClient().from("incident_events").insert({
    organisation_id: organisationId,
    incident_id: incidentId,
    event_type: eventType,
    actor_id: await currentUserId(),
    from_status: options.fromStatus ?? null,
    to_status: options.toStatus ?? null,
    note: options.note ?? null,
  });
  if (error) throw error;
}

/* ------------------- follow-up: workshop and supplier lookups ------------------- */
// Read through the same follow-up guard: dispatcher, supervisor, driver and Starter orgs never run these.

export type IncidentSupplierOption = { id: string; name: string };

export async function listIncidentSuppliers(organisationId: string, access: IncidentAccess): Promise<IncidentSupplierOption[]> {
  requireFollowup(access);
  const { data, error } = await createClient()
    .from("suppliers")
    .select("id, name")
    .eq("organisation_id", organisationId)
    .eq("active", true)
    .is("deleted_at", null)
    .order("name", { ascending: true });
  if (error) throw error;
  return (data ?? []) as IncidentSupplierOption[];
}

export type IncidentWorkshopBillOption = { id: string; invoice_ref: string; bill_date: string; total_incl: number; supplier_id: string };

export async function listVehicleWorkshopBills(organisationId: string, vehicleId: string, access: IncidentAccess): Promise<IncidentWorkshopBillOption[]> {
  requireFollowup(access);
  const { data, error } = await createClient()
    .from("workshop_bills")
    .select("id, invoice_ref, bill_date, total_incl, supplier_id")
    .eq("organisation_id", organisationId)
    .eq("vehicle_id", vehicleId)
    .is("deleted_at", null)
    .order("bill_date", { ascending: false })
    .limit(50);
  if (error) throw error;
  return ((data ?? []) as Array<IncidentWorkshopBillOption & { total_incl: number | string }>).map((b) => ({ ...b, total_incl: Number(b.total_incl) }));
}

/** Slim rows for bell alerts (no money, no injuries). RLS limits drivers to their own incidents. */
export async function listIncidentsForAlerts(organisationId: string) {
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const { data, error } = await createClient()
    .from("incidents")
    .select("id, reference_code, status, police_reported, police_legal_deadline_at, police_nudge_deadline_at, created_at, updated_at, vehicles:vehicle_id (registration_number)")
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return ((data ?? []) as unknown as Array<Record<string, unknown> & { vehicles: { registration_number: string | null } | null }>).map(({ vehicles, ...r }) => ({
    ...r,
    registration: vehicles?.registration_number ?? null,
  })) as unknown as import("@/features/notifications/lib/alerts").IncidentAlertRow[];
}

/** Incidents for one vehicle (history list + off-road badge). No money, no injuries. */
export async function listVehicleIncidentSummaries(organisationId: string, vehicleId?: string) {
  let q = createClient()
    .from("incidents")
    .select("id, vehicle_id, reference_code, occurred_at, status, vehicle_driveable, off_road_from, off_road_to")
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .neq("status", "draft")
    .order("occurred_at", { ascending: false })
    .limit(vehicleId ? 10 : 200);
  if (vehicleId) q = q.eq("vehicle_id", vehicleId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as Array<{ id: string; vehicle_id: string; reference_code: string; occurred_at: string; status: string; vehicle_driveable: boolean; off_road_from: string | null; off_road_to: string | null }>;
}
