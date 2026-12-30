import { DriverShell } from "@/components/layout/driver-shell";
import { requireRole } from "@/lib/auth/require-permission";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DriverLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireRole("driver");

  // Rental-fleet drivers get "My rental". Fails soft: any error means the normal staff portal.
  let rentalDriver = false;
  try {
    const supabase = await createClient();
    const { data } = await supabase.rpc("rental_my_summary");
    rentalDriver = data !== null && data !== undefined;
  } catch {
    rentalDriver = false;
  }

  return (
    <DriverShell
      rentalDriver={rentalDriver}
      profile={session.profile}
      memberships={session.memberships}
      activeOrganisationId={session.activeOrganisationId}
      isPlatformOwner={session.isPlatformOwner}
    >
      {children}
    </DriverShell>
  );
}
