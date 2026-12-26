/** Pure rules for the required-documents checklist per driver (org_required_driver_docs, N4). No I/O. */

/** Mirrors public.driver_doc_type. */
export const DRIVER_DOC_TYPES = ["driver_licence", "prdp"] as const;
export type DriverDocType = (typeof DRIVER_DOC_TYPES)[number];

export const DRIVER_DOC_LABELS: Record<DriverDocType, string> = {
  driver_licence: "Driver licence",
  prdp: "Professional driving permit (PrDP)",
};

export type RequiredDocRow = { doc_type: string; required: boolean };
export type DriverDocRow = {
  driver_id: string;
  doc_type: string;
  is_current: boolean;
  deleted_at: string | null;
  review_status: string;
};
export type DriverRef = { id: string; name: string };
export type MissingRequiredDoc = { driverId: string; driverName: string; docType: DriverDocType };

const isDocType = (t: string): t is DriverDocType => (DRIVER_DOC_TYPES as readonly string[]).includes(t);

/** Is this doc type required? No row = not required (the checklist starts empty). */
export function isDocRequired(rows: readonly RequiredDocRow[], docType: string): boolean {
  return rows.some((r) => r.doc_type === docType && r.required === true);
}

export function requiredDocTypes(rows: readonly RequiredDocRow[]): DriverDocType[] {
  return DRIVER_DOC_TYPES.filter((t) => isDocRequired(rows, t));
}

/** A document counts when it is the current, undeleted, accepted copy (pending or rejected uploads do not). */
export function holdsDoc(docs: readonly DriverDocRow[], driverId: string, docType: string): boolean {
  return docs.some((d) => d.driver_id === driverId && d.doc_type === docType && d.is_current && !d.deleted_at && d.review_status === "accepted");
}

/** Drivers lacking a required document, in driver then checklist order. Empty checklist = nothing missing. */
export function findMissingRequiredDocs(drivers: readonly DriverRef[], docs: readonly DriverDocRow[], required: readonly RequiredDocRow[]): MissingRequiredDoc[] {
  const types = requiredDocTypes(required).filter(isDocType);
  if (types.length === 0) return [];
  const out: MissingRequiredDoc[] = [];
  for (const d of drivers) {
    for (const t of types) {
      if (!holdsDoc(docs, d.id, t)) out.push({ driverId: d.id, driverName: d.name, docType: t });
    }
  }
  return out;
}
