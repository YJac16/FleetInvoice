import { guardPlatformPage } from "@/lib/platform/server";

export const dynamic = "force-dynamic";

/** Server guard for /platform: platform_owner only. Everyone else gets a 404. */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  await guardPlatformPage();
  return <>{children}</>;
}
