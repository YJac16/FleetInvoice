import { PlatformPage } from "@/features/platform/components/platform-page";
import { guardPlatformPage, loadPlatformData } from "@/lib/platform/server";

export const dynamic = "force-dynamic";

export default async function Page() {
  const access = await guardPlatformPage();
  const data = await loadPlatformData(access.supabase);
  return <PlatformPage data={data} />;
}
