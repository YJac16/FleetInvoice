import { PlatformShell } from "@/features/platform/components/platform-shell";
import { guardPlatformPage } from "@/lib/platform/server";

export const dynamic = "force-dynamic";

/**
 * GoOps Developer Hub: standalone shell for /platform: its own sidebar, mobile nav and top bar, outside the
 * client-organisation (dashboard) layout. platform_owner only; everyone else gets a 404, signed-out visitors go to /platform/login.
 */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const access = await guardPlatformPage();
  return <PlatformShell email={access.session.email}>{children}</PlatformShell>;
}
