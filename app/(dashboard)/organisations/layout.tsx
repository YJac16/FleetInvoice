import { guardPlatformOwner } from "@/lib/auth/platform-owner-guard";

export const dynamic = "force-dynamic";

/** /organisations is platform-owner only; everyone else goes to /dashboard (server-side). */
export default async function OrganisationsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardPlatformOwner();
  return <>{children}</>;
}
