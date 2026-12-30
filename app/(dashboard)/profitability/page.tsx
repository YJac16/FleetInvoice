import { ProfitabilityPage } from "@/features/profitability/components/profitability-page";
import { isRangePreset, resolveRange, todayInSast, type RangePreset } from "@/lib/profitability/engine";
import { guardProfitabilityPage, loadProfitability } from "@/lib/profitability/server";
import { loadRentalProfitability } from "@/lib/rental/load";
import { resolveRentalAccess } from "@/lib/rental/server";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  // Re-check here as well as in the layout: the page never trusts that a layout ran.
  const access = await guardProfitabilityPage();
  const sp = await searchParams;

  const presetParam = one(sp.preset);
  const preset: RangePreset = isRangePreset(presetParam) ? presetParam : "monthly";
  const range = resolveRange(preset, todayInSast(), { from: one(sp.from), to: one(sp.to) });
  const includeDrafts = one(sp.drafts) === "1";

  const data = await loadProfitability(access, range, includeDrafts);
  // Rental fleet tab: admin-only and soft-failing, so Staff & Travel profitability never depends on it.
  let rental = null;
  try {
    const r = await resolveRentalAccess(access.session);
    if (r.status === "ok") rental = await loadRentalProfitability(r, range);
  } catch {
    rental = null;
  }
  return <ProfitabilityPage data={data} preset={preset} rental={rental} />;
}
