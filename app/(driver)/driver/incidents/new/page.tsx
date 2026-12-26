import { DriverIncidentForm } from "@/features/incidents/components/driver-incident-form";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <div className="min-w-0 space-y-4">
      <h1 className="text-lg font-semibold">Report an incident</h1>
      <DriverIncidentForm />
    </div>
  );
}
