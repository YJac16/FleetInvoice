/**
 * Owner dimension (migration 00088, 'mansur' added by 00125): drivers,
 * vehicles and invoices carry owner_tag 'yaseen' | 'fadia' | 'mansur' | null
 * (null = unassigned). Driver-week
 * invoices take the driver's owner; invoices without a driver use their own
 * owner_tag.
 */
export const OWNER_TAGS = ["yaseen", "fadia", "mansur"] as const;
export type OwnerTag = (typeof OWNER_TAGS)[number];

/** "unassigned" is the bucket for rows with no owner. */
export type OwnerBucket = OwnerTag | "unassigned";

/** Owner filter used by invoices and reports. */
export const OWNER_FILTERS = ["all", ...OWNER_TAGS] as const;
export type OwnerFilter = (typeof OWNER_FILTERS)[number];

const DEFAULT_OWNER_LABELS: Record<OwnerBucket, string> = {
  yaseen: "Yaseen",
  fadia: "Fadia",
  mansur: "Mansur",
  unassigned: "Unassigned",
};

/**
 * Display labels, optionally overridden by NEXT_PUBLIC_OWNER_LABELS, a JSON
 * object such as {"yaseen":"Northgate","fadia":"Harbour","mansur":"Cedar"}. Missing, invalid or
 * partial JSON falls back to the defaults per key. Stored tags never change.
 */
export function buildOwnerLabels(raw: string | undefined | null): Record<OwnerBucket, string> {
  const out = { ...DEFAULT_OWNER_LABELS };
  if (!raw) return out;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const key of Object.keys(out) as OwnerBucket[]) {
        const v = (parsed as Record<string, unknown>)[key];
        if (typeof v === "string" && v.trim()) out[key] = v.trim().slice(0, 40);
      }
    }
  } catch {
    /* invalid JSON: defaults */
  }
  return out;
}

export const OWNER_LABELS: Record<OwnerBucket, string> = buildOwnerLabels(
  process.env.NEXT_PUBLIC_OWNER_LABELS
);

export function buildOwnerFilterLabels(labels: Record<OwnerBucket, string>): Record<OwnerFilter, string> {
  return { all: "All", yaseen: labels.yaseen, fadia: labels.fadia, mansur: labels.mansur };
}

export const OWNER_FILTER_LABELS: Record<OwnerFilter, string> = buildOwnerFilterLabels(OWNER_LABELS);

export function isOwnerTag(value: unknown): value is OwnerTag {
  return typeof value === "string" && (OWNER_TAGS as readonly string[]).includes(value);
}

/** Normalises free text (CSV imports, form values) to an owner tag or null. */
export function parseOwnerTag(value: unknown): OwnerTag | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (v === "" || v === "unassigned" || v === "none") return null;
  return isOwnerTag(v) ? v : null;
}

export function ownerBucket(tag: OwnerTag | null | undefined): OwnerBucket {
  return isOwnerTag(tag) ? tag : "unassigned";
}

export function ownerLabel(tag: OwnerTag | null | undefined): string {
  return OWNER_LABELS[ownerBucket(tag)];
}

/** invoice.drivers.owner_tag ?? invoice.owner_tag ?? null */
export function resolveInvoiceOwner(invoice: {
  owner_tag?: OwnerTag | null;
  drivers?: { owner_tag?: OwnerTag | null } | null;
}): OwnerTag | null {
  const fromDriver = invoice.drivers?.owner_tag;
  if (isOwnerTag(fromDriver)) return fromDriver;
  return isOwnerTag(invoice.owner_tag) ? invoice.owner_tag : null;
}

export function matchesOwnerFilter(
  tag: OwnerTag | null | undefined,
  filter: OwnerFilter
): boolean {
  if (filter === "all") return true;
  return tag === filter;
}
