import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/shared/page-header";
import { VehiclePanel } from "@/features/rental/components/vehicle-panel";
import { guardRentalPage } from "@/lib/rental/server";

export const dynamic = "force-dynamic";

export default async function RentalVehiclePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, organisationId: org } = await guardRentalPage();
  const { data: v } = await supabase
    .from("vehicles")
    .select("id,name,registration_number,fleet_label,license_disc_expires_on,operating_permit_expires_on")
    .eq("id", id).eq("organisation_id", org).is("deleted_at", null).maybeSingle();
  if (!v || v.fleet_label !== "rental_fleet") notFound();

  const [prof, ins, comp, imp, drivers, insDrivers, log] = await Promise.all([
    supabase.from("rental_vehicle_profiles").select("*").eq("vehicle_id", id).maybeSingle(),
    supabase.from("rental_insurance_cover").select("*").eq("vehicle_id", id).order("valid_to", { ascending: false }).limit(1),
    supabase.from("rental_compliance_items").select("*").eq("vehicle_id", id),
    supabase.from("rental_impoundments").select("*").eq("vehicle_id", id).order("impounded_on", { ascending: false }),
    supabase.from("drivers").select("id,full_name").eq("organisation_id", org).eq("fleet_label", "rental_fleet").is("deleted_at", null).order("full_name"),
    supabase.from("rental_insurance_drivers").select("insurance_id,driver_id"),
    supabase.from("rental_vehicle_status_log").select("*").eq("vehicle_id", id).order("created_at", { ascending: false }).limit(8),
  ]);
  const cover = ins.data?.[0] ?? null;
  return (
    <div className="min-w-0">
      <PageHeader
        title={`${v.name}${v.registration_number ? ` · ${v.registration_number}` : ""}`}
        description="Rental car: status, insurance, documents, impound and who had the car."
        actions={<Link href="/rental-fleet" className="text-sm text-primary underline underline-offset-2">Back to Rental fleet</Link>}
      />
      <VehiclePanel
        vehicle={{ id: v.id, discExpires: v.license_disc_expires_on, permitExpires: v.operating_permit_expires_on }}
        profile={prof.data} cover={cover}
        named={((insDrivers.data ?? []) as { insurance_id: string; driver_id: string }[]).filter((x) => x.insurance_id === cover?.id).map((x) => x.driver_id)}
        compliance={(comp.data ?? []) as never[]} impounds={(imp.data ?? []) as never[]}
        drivers={(drivers.data ?? []).map((d) => ({ value: d.id, label: d.full_name }))}
        log={(log.data ?? []) as never[]}
      />
    </div>
  );
}
