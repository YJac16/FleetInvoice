import { PlatformPage } from "@/features/platform/components/platform-page";
import { parsePlatformTab } from "@/features/platform/lib/tabs";
import { guardPlatformPage, loadPlatformData } from "@/lib/platform/server";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const access = await guardPlatformPage();
  const { tab } = await searchParams;
  const data = await loadPlatformData(access.supabase);
  return <PlatformPage data={data} tab={parsePlatformTab(tab)} />;
}
