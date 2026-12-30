import { notFound } from "next/navigation";
import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { DriverPanel } from "@/features/rental/components/driver-panel";
import { guardRentalPage } from "@/lib/rental/server";

export const dynamic = "force-dynamic";

export default async function RentalDriverPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, organisationId: org } = await guardRentalPage();

  const { data: driver } = await supabase
    .from("drivers")
    .select("id,full_name,phone,email,fleet_label,license_expires_on,pdp_expires_on")
    .eq("id", id).eq("organisation_id", org).is("deleted_at", null).maybeSingle();
  if (!driver || driver.fleet_label !== "rental_fleet") notFound();

  const [prof, agr, pos, ledger, pays, fines, debts, checkins, vehicles, reductions] = await Promise.all([
    supabase.from("rental_driver_profiles").select("*").eq("driver_id", id).maybeSingle(),
    supabase.from("rental_agreements").select("*").eq("driver_id", id).order("created_at", { ascending: false }).limit(1),
    supabase.rpc("rental_positions", { p_org: org }),
    supabase.from("rental_ledger").select("id,created_at,bucket,entry_type,amount,due_date,reason,document_path,received_by").eq("driver_id", id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(60),
    supabase.from("rental_payments").select("id,amount,method,source,status,received_by,received_on,reference,proof_path,deposit_marked").eq("driver_id", id).order("created_at", { ascending: false }).limit(15),
    supabase.from("rental_fines").select("*").eq("driver_id", id).order("offence_at", { ascending: false }),
    supabase.from("rental_closed_debts").select("*").eq("driver_id", id),
    supabase.from("rental_checkins").select("id,submitted_at,odometer,odometer_flags,odometer_status,all_ok,issues,needs_attention,acknowledged_at,notes").eq("driver_id", id).order("submitted_at", { ascending: false }).limit(8),
    supabase.from("vehicles").select("id,name,registration_number").eq("organisation_id", org).eq("fleet_label", "rental_fleet").is("deleted_at", null).order("name"),
    supabase.from("rental_rent_reductions").select("*").order("from_week", { ascending: false }).limit(10),
  ]);
  const agreement = agr.data?.[0] ?? null;
  const gate = agreement
    ? await supabase.rpc("rental_gate_check", { p_org: org, p_agreement: agreement.id, p_driver: id })
    : { data: [] as unknown[] };
  const compare = agreement
    ? await supabase.rpc("rental_handover_compare", { p_org: org, p_agreement: agreement.id, p_driver: id })
    : { data: null };
  const handovers = agreement
    ? await supabase.from("rental_handovers").select("id,kind,occurred_at,odometer,fuel_level,driver_signed_at,office_signed_at,office_completed_reason,is_final").eq("agreement_id", agreement.id).order("occurred_at", { ascending: false })
    : { data: [] };
  const position = ((pos.data ?? []) as Record<string, unknown>[]).find((p) => p.driver_id === id) ?? null;

  return (
    <div className="min-w-0">
      <PageHeader
        title={driver.full_name}
        description={`Rental driver · ${driver.phone ?? "no phone"}`}
        actions={<Link href="/rental-fleet" className="text-sm text-primary underline underline-offset-2">Back to Rental fleet</Link>}
      />
      <DriverPanel
        driver={{ id: driver.id, name: driver.full_name, phone: driver.phone }}
        profile={prof.data}
        agreement={agreement}
        position={position}
        gate={(gate.data ?? []) as never[]}
        compare={compare.data}
        ledger={(ledger.data ?? []) as never[]}
        payments={(pays.data ?? []) as never[]}
        fines={(fines.data ?? []) as never[]}
        debts={(debts.data ?? []) as never[]}
        checkins={(checkins.data ?? []) as never[]}
        handovers={(handovers.data ?? []) as never[]}
        vehicles={(vehicles.data ?? []).map((v) => ({ id: v.id, label: `${v.name}${v.registration_number ? ` (${v.registration_number})` : ""}` }))}
        reductions={((reductions.data ?? []) as { agreement_id: string }[]).filter((r) => r.agreement_id === agreement?.id) as never[]}
      />
    </div>
  );
}
