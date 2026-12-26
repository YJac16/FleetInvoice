/** Pure rules for vehicle categories and custom fields (org_vehicle_categories, org_custom_field_defs, N5). No I/O. */

export const CUSTOM_FIELD_ENTITIES = ["vehicle", "driver", "trip"] as const;
export type CustomFieldEntity = (typeof CUSTOM_FIELD_ENTITIES)[number];
export const ENTITY_LABELS: Record<CustomFieldEntity, string> = { vehicle: "Vehicles", driver: "Drivers", trip: "Trips" };

export const CUSTOM_FIELD_TYPES = ["text", "number", "date", "select", "checkbox"] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];
export const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  select: "Choice list",
  checkbox: "Yes / no",
};

export type CustomFieldDef = {
  id: string;
  entity: string;
  label: string;
  field_type: string;
  options: string[] | null;
  required: boolean;
  sort_order: number;
  active: boolean;
};
export type VehicleCategory = { id: string; name: string; active: boolean };

export const MAX_LABEL = 60;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Trim and collapse inner spaces. Returns an error message or the clean text. */
export function cleanName(raw: string, what = "Name"): { ok: true; value: string } | { ok: false; message: string } {
  const value = raw.replace(/\s+/g, " ").trim();
  if (value.length === 0) return { ok: false, message: `${what} is required.` };
  if (value.length > MAX_LABEL) return { ok: false, message: `${what} must be ${MAX_LABEL} characters or fewer.` };
  return { ok: true, value };
}

export function isDuplicateName(existing: readonly string[], name: string, exceptName?: string): boolean {
  const n = name.toLowerCase();
  return existing.some((e) => e.toLowerCase() === n && e.toLowerCase() !== (exceptName ?? "").toLowerCase());
}

/** "Red, Blue\nGreen" -> ["Red","Blue","Green"] (unique, trimmed, max 30 entries of 60 characters). */
export function parseOptions(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[\n,]/)) {
    const v = part.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL);
    if (v && !seen.has(v.toLowerCase())) {
      seen.add(v.toLowerCase());
      out.push(v);
    }
  }
  return out.slice(0, 30);
}

export function validateFieldDef(input: { label: string; field_type: string; optionsText: string }):
  | { ok: true; label: string; options: string[] | null }
  | { ok: false; message: string } {
  const label = cleanName(input.label, "Label");
  if (!label.ok) return label;
  if (!(CUSTOM_FIELD_TYPES as readonly string[]).includes(input.field_type)) return { ok: false, message: "Choose a field type." };
  if (input.field_type === "select") {
    const options = parseOptions(input.optionsText);
    if (options.length < 2) return { ok: false, message: "A choice list needs at least two choices." };
    return { ok: true, label: label.value, options };
  }
  return { ok: true, label: label.value, options: null };
}

/** Error message for one value, or null when fine. Empty is only an error when the field is required. */
export function validateFieldValue(def: Pick<CustomFieldDef, "label" | "field_type" | "options" | "required">, value: string): string | null {
  const v = value.trim();
  if (v === "") return def.required && def.field_type !== "checkbox" ? `${def.label} is required.` : null;
  if (v.length > 500) return `${def.label} must be 500 characters or fewer.`;
  switch (def.field_type) {
    case "number":
      return Number.isFinite(Number(v)) ? null : `${def.label} must be a number.`;
    case "date":
      return ISO_DATE.test(v) && !Number.isNaN(Date.parse(v)) ? null : `${def.label} must be a date.`;
    case "select":
      return (def.options ?? []).includes(v) ? null : `${def.label}: choose one of the listed choices.`;
    case "checkbox":
      return v === "true" || v === "false" ? null : `${def.label} must be yes or no.`;
    default:
      return null;
  }
}

/** Active definitions for one entity in display order. */
export function defsForEntity(defs: readonly CustomFieldDef[], entity: CustomFieldEntity): CustomFieldDef[] {
  return defs
    .filter((d) => d.entity === entity && d.active)
    .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
}
