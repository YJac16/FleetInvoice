import { guardRentalPage } from "@/lib/rental/server";

export const dynamic = "force-dynamic";

/** Server guard for /rental-fleet: admin or platform owner, Scale plan, module flag on. Everyone else gets a 404. */
export default async function RentalFleetLayout({ children }: { children: React.ReactNode }) {
  await guardRentalPage();
  return <>{children}</>;
}
