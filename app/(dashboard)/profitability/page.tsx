import { ProfitabilityPage } from "@/features/profitability/components/profitability-page";
import { isRangePreset, resolveRange, todayInSast, type RangePreset } from "@/lib/profitability/engine";
import { guardProfitabilityPage, loadProfitability } from "@/lib/profitability/server";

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
  return <ProfitabilityPage data={data} preset={preset} />;
}
