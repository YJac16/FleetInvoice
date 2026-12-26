import { DriverIncidentDetail } from "@/features/incidents/components/driver-incident-detail";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DriverIncidentDetail incidentId={id} />;
}
