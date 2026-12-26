import { redirect } from "next/navigation";

import { DriverIncidentForm } from "@/features/incidents/components/driver-incident-form";
import { getSessionContext } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function Page() {
  const session = await getSessionContext();
  if (!session || !hasPermission(session.activeRole, "incidents:manage", session.isPlatformOwner)) redirect("/incidents");
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-sans font-semibold text-2xl">Log incident</h1>
      <DriverIncidentForm listPath="/incidents" />
    </div>
  );
}
