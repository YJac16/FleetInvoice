/** Pure rules for the fuel-vs-income flag (N8), the brand accent (N9) and CSV cells (N10). No I/O. */
import type { AppRole } from "@/lib/constants";

/* ---------- N8: fuel vs income flag ---------- */

/** Finance roles only: admin, manager (and the platform owner). Never drivers or other office roles. */
export function canSeeFuelIncomeFlag(role: AppRole | null | undefined, isPlatformOwner: boolean): boolean {
  if (isPlatformOwner) return true;
  return role === "organisation_admin" || role === "manager";
}

/** Whole or one-decimal percentage from 1 to 100, or null for blank. */
export function parseFuelPct(raw: string): { ok: true; value: number | null } | { ok: false; message: string } {
  const t = raw.trim().replace(",", ".");
  if (t === "") return { ok: true, value: null };
  if (!/^\d{1,3}(\.\d)?$/.test(t)) return { ok: false, message: "Enter a percentage such as 30 or 27.5." };
  const n = Number(t);
  if (n < 1 || n > 100) return { ok: false, message: "Use a percentage from 1 to 100." };
  return { ok: true, value: n };
}

export type FuelIncomeResult = { ratioPct: number; over: boolean };

/** Fuel cost as a share of income. null when there is no threshold or no income to compare with. */
export function fuelIncomeFlag(input: { cost: number | null; income: number | null; thresholdPct: number | null }): FuelIncomeResult | null {
  const { cost, income, thresholdPct } = input;
  if (thresholdPct === null || cost === null || income === null || income <= 0) return null;
  const ratioPct = Math.round((cost / income) * 1000) / 10;
  return { ratioPct, over: ratioPct > thresholdPct };
}

/* ---------- N9: brand accent ---------- */

const HEX6 = /^#[0-9A-Fa-f]{6}$/;
export function parseAccent(raw: string): { ok: true; value: string | null } | { ok: false; message: string } {
  const t = raw.trim();
  if (t === "") return { ok: true, value: null };
  if (!HEX6.test(t)) return { ok: false, message: "Use a colour like #0A7C66 (six hex digits)." };
  return { ok: true, value: t.toUpperCase() };
}

type Rgb = [number, number, number];
const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const toHex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const mix = (hex: string, target: Rgb, t: number): string => toHex(toRgb(hex).map((v, i) => v + (target[i] - v) * t) as Rgb);

/** Surfaces the accent sits on (app background and card in each theme) and the two text colours used on it. */
export const ACCENT_SURFACES = { light: ["#FFFFFF", "#E8EDF2"], dark: ["#071428", "#0B1F3B"] } as const;
const INK = "#0B1F3B";
const WHITE = "#FFFFFF";
export const MIN_TEXT_CONTRAST = 4.5;

/**
 * The accent adjusted for one theme: nudged darker (light) or lighter (dark) until it reads at
 * 4.5:1 on that theme's surfaces, with white or navy text on top chosen for the higher contrast.
 * A colour that already passes is returned unchanged.
 */
export function accentForTheme(hex: string, theme: "light" | "dark"): { accent: string; foreground: string; contrast: number } {
  const surfaces = ACCENT_SURFACES[theme];
  const target: Rgb = theme === "light" ? [0, 0, 0] : [255, 255, 255];
  const ok = (c: string) => surfaces.every((s) => contrastRatio(c, s) >= MIN_TEXT_CONTRAST);
  let accent = hex.toUpperCase();
  for (let t = 0.05; !ok(accent) && t <= 1.0001; t += 0.05) accent = mix(hex, target, t);
  const foreground = contrastRatio(accent, WHITE) >= contrastRatio(accent, INK) ? WHITE : INK;
  return { accent, foreground, contrast: Math.min(...surfaces.map((s) => contrastRatio(accent, s))) };
}

/** CSS that overrides accent tokens only (buttons, links, focus ring, active nav, first chart colour). */
export function accentCss(hex: string): string {
  const l = accentForTheme(hex, "light");
  const d = accentForTheme(hex, "dark");
  const block = (a: { accent: string; foreground: string }) =>
    `--accent:${a.accent};--accent-foreground:${a.foreground};--ring:${a.accent};--rail-accent:${a.accent};` +
    `--sidebar-primary:${a.accent};--sidebar-primary-foreground:${a.foreground};--sidebar-accent:${a.accent};` +
    `--sidebar-accent-foreground:${a.foreground};--sidebar-ring:${a.accent};--chart-1:${a.accent};`;
  return `:root{${block(l)}}\n.dark{${block(d)}}`;
}

/* ---------- N10: CSV ---------- */

/** Stops a text cell from being run as a formula when opened in a spreadsheet. */
export function safeCsvText(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
}

export type CsvTable = { headers: string[]; rows: Record<string, unknown>[] };
const clean = (rows: Record<string, unknown>[]) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" ? v : safeCsvText(v)])));

export function tripsCsv(trips: { route: string; planned_start: string | null; planned_end: string | null; area: string; driver: string; status: string }[]): CsvTable {
  return {
    headers: ["Route", "Planned start", "Planned end", "Area", "Driver", "Status"],
    rows: clean(trips.map((t) => ({ Route: t.route, "Planned start": t.planned_start, "Planned end": t.planned_end, Area: t.area, Driver: t.driver, Status: t.status }))),
  };
}

export function invoicesCsv(invoices: { company: string; driver: string; period_start: string; period_end: string; status: string; currency: string; subtotal: number; total: number; invoice_number: string | null }[]): CsvTable {
  return {
    headers: ["Invoice number", "Company", "Driver", "Period start", "Period end", "Status", "Currency", "Subtotal", "Total"],
    rows: clean(invoices.map((i) => ({ "Invoice number": i.invoice_number, Company: i.company, Driver: i.driver, "Period start": i.period_start, "Period end": i.period_end, Status: i.status, Currency: i.currency, Subtotal: i.subtotal, Total: i.total }))),
  };
}

/** Amounts only when includeAmounts (finance). Otherwise the columns are not in the file at all. */
export function fuelCsv(
  fills: { filled_at: string; vehicle: string; litres: number; odometer_km: number; station_name: string | null; fuel_type: string | null; total_amount: number | null; currency: string | null }[],
  includeAmounts: boolean
): CsvTable {
  const headers = ["Filled at", "Vehicle", "Litres", "Odometer km", "Station", "Fuel type", ...(includeAmounts ? ["Total amount", "Currency"] : [])];
  return {
    headers,
    rows: clean(
      fills.map((f) => ({
        "Filled at": f.filled_at,
        Vehicle: f.vehicle,
        Litres: f.litres,
        "Odometer km": f.odometer_km,
        Station: f.station_name,
        "Fuel type": f.fuel_type,
        ...(includeAmounts ? { "Total amount": f.total_amount, Currency: f.currency } : {}),
      }))
    ),
  };
}

export function maintenanceBillsCsv(bills: { bill_date: string; invoice_ref: string; supplier_name: string; vehicle_label: string | null; status: string; total_incl: number }[]): CsvTable {
  return {
    headers: ["Bill date", "Supplier invoice number", "Supplier", "Vehicle", "Status", "Total incl VAT"],
    rows: clean(bills.map((b) => ({ "Bill date": b.bill_date, "Supplier invoice number": b.invoice_ref, Supplier: b.supplier_name, Vehicle: b.vehicle_label, Status: b.status, "Total incl VAT": b.total_incl }))),
  };
}
