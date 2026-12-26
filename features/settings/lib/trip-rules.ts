/** Pure rules for required trip fields and the trip number format (org_settings.trip_required_fields / trip_number_format, N6). No I/O. */

/** Optional trip fields an org can insist on. Price and flight numbers are deliberately not offered. */
export const TRIP_FIELD_OPTIONS = ["vehicle", "notes", "total_km", "pax_count"] as const;
export type TripFieldKey = (typeof TRIP_FIELD_OPTIONS)[number];
export const TRIP_FIELD_LABELS: Record<TripFieldKey, string> = {
  vehicle: "Vehicle",
  notes: "Notes",
  total_km: "Kilometres",
  pax_count: "Passengers",
};

export type TripRules = { flagOn: boolean; required: TripFieldKey[]; format: string | null };
export const TRIP_RULES_OFF: TripRules = { flagOn: false, required: [], format: null };

const isKey = (k: string): k is TripFieldKey => (TRIP_FIELD_OPTIONS as readonly string[]).includes(k);
export function cleanRequiredFields(raw: readonly string[] | null | undefined): TripFieldKey[] {
  return TRIP_FIELD_OPTIONS.filter((k) => (raw ?? []).filter(isKey).includes(k));
}

export type TripFieldValues = Partial<Record<TripFieldKey, string | number | null | undefined>>;

function filled(key: TripFieldKey, v: string | number | null | undefined): boolean {
  if (v === null || v === undefined) return false;
  if (key === "total_km" || key === "pax_count") {
    const n = typeof v === "number" ? v : Number(String(v).trim());
    return String(v).trim() !== "" && Number.isFinite(n) && n > 0;
  }
  return String(v).trim() !== "";
}

/** Labels of required fields that are empty. Always [] while the flag is off, so nothing is enforced by default. */
export function missingTripFields(rules: TripRules, values: TripFieldValues): string[] {
  if (!rules.flagOn) return [];
  return rules.required.filter((k) => !filled(k, values[k])).map((k) => TRIP_FIELD_LABELS[k]);
}

export function tripRulesMessage(missing: readonly string[]): string {
  return `Fill in: ${missing.join(", ")}. Your organisation requires ${missing.length === 1 ? "it" : "these"} on every trip.`;
}

/** Tokens: {YYYY} {YY} {MM} and exactly one {SEQ} or {SEQ:n} (n = zero padding, 1 to 8). */
const TOKEN = /\{(YYYY|YY|MM|SEQ(?::[1-8])?)\}/g;
export function validateTripNumberFormat(raw: string): { ok: true; value: string | null } | { ok: false; message: string } {
  const f = raw.trim();
  if (f === "") return { ok: true, value: null };
  if (f.length > 40) return { ok: false, message: "Use 40 characters or fewer." };
  if (!/^[A-Za-z0-9/_\-.: {}]+$/.test(f)) return { ok: false, message: "Use letters, numbers, / _ - . and the tokens in braces." };
  const rest = f.replace(TOKEN, "");
  if (/[{}]/.test(rest)) return { ok: false, message: "Unknown token. Use {YYYY}, {YY}, {MM} and {SEQ} or {SEQ:5}." };
  const seq = f.match(/\{SEQ(?::[1-8])?\}/g) ?? [];
  if (seq.length !== 1) return { ok: false, message: "Include exactly one {SEQ} for the running number." };
  return { ok: true, value: f };
}

export function previewTripNumber(format: string, now: Date, seq: number): string {
  const yyyy = String(now.getUTCFullYear());
  return format.replace(TOKEN, (_m, t: string) => {
    if (t === "YYYY") return yyyy;
    if (t === "YY") return yyyy.slice(2);
    if (t === "MM") return String(now.getUTCMonth() + 1).padStart(2, "0");
    const pad = t.includes(":") ? Number(t.split(":")[1]) : 1;
    return String(seq).padStart(pad, "0");
  });
}
