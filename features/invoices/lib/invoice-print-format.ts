/** Invoices are always shown in SAST, never the device/server zone. */
const INVOICE_TIME_ZONE = "Africa/Johannesburg";

const sastParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: INVOICE_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
});

function sastPart(d: Date, type: Intl.DateTimeFormatPartTypes): string {
  return sastParts.formatToParts(d).find((p) => p.type === type)?.value ?? "";
}

/** dd/MM/yyyy (SAST) — matches Yaseen shuttle invoice PDFs */
export function formatInvoiceDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return `${sastPart(d, "day")}/${sastPart(d, "month")}/${sastPart(d, "year")}`;
}

/**
 * Invoice print date = Monday after the service week.
 * Weekly periods store Mon–Sun; `period_end` may be inclusive Sunday or exclusive Monday.
 */
export function computeInvoiceDateFromPeriodEnd(
  periodEnd: string | null | undefined
): string | null {
  if (!periodEnd?.trim()) return null;

  const dateOnly = periodEnd.trim().slice(0, 10);
  const d = new Date(`${dateOnly}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;

  const day = d.getUTCDay();

  if (day === 1) {
    return dateOnly;
  }

  if (day === 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  const daysToSunday = 7 - day;
  d.setUTCDate(d.getUTCDate() + daysToSunday + 1);
  return d.toISOString().slice(0, 10);
}

/** Customer-facing invoice Date — never falls back to created_at. */
export function resolveInvoicePrintDate(input: {
  issued_at?: string | null;
  period_end?: string | null;
}): string {
  if (input.issued_at) {
    return formatInvoiceDate(input.issued_at);
  }

  const computed = computeInvoiceDateFromPeriodEnd(input.period_end);
  if (computed) {
    return formatInvoiceDate(computed);
  }

  return "—";
}

/** 18h00 / 12h30 (SAST) — matches shuttle invoice time column */
export function formatInvoiceTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const h = Number(sastPart(d, "hour"));
  const m = Number(sastPart(d, "minute"));
  if (m === 0) return `${h}h00`;
  return `${h}h${String(m).padStart(2, "0")}`;
}

/** R300.00 / R3,300.00 — dot decimals like the shuttle invoice PDF */
export function formatZarAmount(amount: number | string): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(n)) return "R—";
  const [whole, fraction = "00"] = n.toFixed(2).split(".");
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `R${groupedWhole}.${fraction}`;
}

export function formatInvoicePeriod(
  start: string | null | undefined,
  end: string | null | undefined
): string {
  return `${formatInvoiceDate(start)} - ${formatInvoiceDate(end)}`;
}

export type InvoiceCoverMetaLine = {
  label: "DRIVER" | "REG NO";
  value: string;
};

/**
 * Left cover block under INVOICE TO.
 * DRIVER is one line; REG NO is the next line. Never combine them.
 */
export function buildInvoiceCoverMetaLines(
  driverLabel: string | null | undefined,
  vehicleReg: string | null | undefined
): InvoiceCoverMetaLine[] {
  const lines: InvoiceCoverMetaLine[] = [];
  const driver = driverLabel?.trim() ?? "";
  if (driver && driver !== "—") {
    lines.push({ label: "DRIVER", value: driver });
  }
  const reg = vehicleReg?.trim() ?? "";
  if (reg && reg !== "—") {
    lines.push({ label: "REG NO", value: reg });
  }
  return lines;
}
