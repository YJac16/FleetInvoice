/** R300.00 / R3,300.00: "R" prefix, comma thousands, always 2 decimals. Display only. */
export function formatZarAmount(amount: number | string): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(n)) return "R—";
  const [whole, fraction = "00"] = n.toFixed(2).split(".");
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `R${groupedWhole}.${fraction}`;
}

/** ZAR (or no currency) shows as R1,035.00; any other currency keeps its code. */
export function formatMoney(amount: number | string, currency?: string | null): string {
  if (!currency || currency.toUpperCase() === "ZAR") return formatZarAmount(amount);
  const n = Number(amount);
  return `${currency} ${Number.isFinite(n) ? n.toFixed(2) : "—"}`;
}
