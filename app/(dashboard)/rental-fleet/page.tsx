import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { FleetLabelManager } from "@/features/rental/components/fleet-label-manager";
import { DEFAULT_RENTAL_SETTINGS, RentalSettings } from "@/features/rental/components/rental-settings";
import { Pill, Section } from "@/features/rental/components/rental-ui";
import { dateSA, zar } from "@/features/rental/lib/format";
import { loadRentalOverview } from "@/lib/rental/load";
import { guardRentalPage } from "@/lib/rental/server";
import { VEHICLE_STATUS_LABELS, DRIVER_STATUS_LABELS, type RentalDriverStatus, type RentalVehicleStatus } from "@/lib/rental/logic";

export const dynamic = "force-dynamic";

const tone = { urgent: "bad", warn: "warn", info: "muted" } as const;

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="whitespace-nowrap text-xl font-semibold tabular-nums">{value}</p>
        {sub ? <p className="text-xs text-muted-foreground">{sub}</p> : null}
      </CardContent>
    </Card>
  );
}

export default async function RentalFleetPage() {
  const access = await guardRentalPage();
  const o = await loadRentalOverview(access);
  const { data: st } = await access.supabase.from("rental_settings").select("*").eq("organisation_id", access.organisationId).maybeSingle();
  const settings = st
    ? {
        checkin_dow: Number(st.checkin_dow), checkin_time: String(st.checkin_time).slice(0, 5), settlement_dow: Number(st.settlement_dow),
        weekly_km_limit: Number(st.weekly_km_limit), cap_deposit_factor: Number(st.cap_deposit_factor), cap_rent_factor: Number(st.cap_rent_factor),
        checkin_grace_days: Number(st.checkin_grace_days), missed_pause_after: Number(st.missed_pause_after),
      }
    : DEFAULT_RENTAL_SETTINGS;
  const [allVehicles, allDrivers] = await Promise.all([
    access.supabase.from("vehicles").select("id,name,registration_number,fleet_label").eq("organisation_id", access.organisationId).is("deleted_at", null).order("name"),
    access.supabase.from("drivers").select("id,full_name,fleet_label").eq("organisation_id", access.organisationId).is("deleted_at", null).order("full_name"),
  ]);
  return (
    <div className="min-w-0">
      <PageHeader
        title="Rental fleet"
        description={`Weekly owner view · ${dateSA(o.today)}. Only things that need action are listed.`}
        actions={<Link href="/profitability" className="text-sm text-primary underline underline-offset-2">Rental profitability</Link>}
      />
      <RentalSettings values={settings} />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Weekly rent due" value={zar(o.rentDue)} />
        <Stat label="Collected this week" value={zar(o.rentCollected)} sub={o.proofsToConfirm ? `${o.proofsToConfirm} proof(s) to confirm` : undefined} />
        <Stat label="Overdue 1–20 days" value={zar(o.arrears.late1)} />
        <Stat label="Overdue 21+ days" value={zar(o.arrears.late21)} sub={o.overCap ? `${o.overCap} over the cap` : undefined} />
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Section title={`Needs action (${o.items.length})`}>
          {o.items.length === 0 ? <p className="text-muted-foreground">Nothing needs action this week.</p> : null}
          <ul className="space-y-2">
            {o.items.map((i) => (
              <li key={i.key} className="flex min-w-0 items-start gap-2">
                <Pill tone={tone[i.level]}>{i.level === "urgent" ? "Urgent" : i.level === "warn" ? "Soon" : "Note"}</Pill>
                <div className="min-w-0">
                  {i.href ? <Link href={i.href} className="font-medium break-words hover:underline">{i.title}</Link> : <span className="font-medium break-words">{i.title}</span>}
                  <p className="break-words text-xs text-muted-foreground">{i.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </Section>
        <div className="min-w-0 space-y-4">
          <Section title="Drivers">
            <ul className="divide-y divide-border">
              {o.drivers.map((d) => (
                <li key={d.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <Link href={`/rental-fleet/drivers/${d.id}`} className="font-medium break-words hover:underline">{d.name}</Link>
                    <p className="break-words text-xs text-muted-foreground">{d.vehicle ?? "No car"} · {DRIVER_STATUS_LABELS[d.status as RentalDriverStatus] ?? d.status}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Pill tone={d.standing.tone}>{d.standing.label}{d.standing.label === "Overdue" ? ` ${zar(d.overdue)}` : d.standing.label === "Closed debt" || d.standing.label === "Absconded" || d.standing.label === "Written off" ? (d.closedDebt > 0 ? ` ${zar(d.closedDebt)}` : "") : ""}</Pill>
                  </div>
                </li>
              ))}
              {o.drivers.length === 0 ? <li className="py-2 text-muted-foreground">No rental drivers yet. Label a driver as Rental Fleet on the Drivers page.</li> : null}
            </ul>
          </Section>
          <Section title="Cars">
            <ul className="divide-y divide-border">
              {o.vehicles.map((v) => (
                <li key={v.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                  <Link href={`/rental-fleet/vehicles/${v.id}`} className="font-medium break-words hover:underline">{v.name}{v.registration ? ` · ${v.registration}` : ""}</Link>
                  <Pill tone={v.status === "rented" || v.status === "available" ? "ok" : v.status === "retired" ? "muted" : "warn"}>{VEHICLE_STATUS_LABELS[v.status as RentalVehicleStatus] ?? v.status}</Pill>
                </li>
              ))}
              {o.vehicles.length === 0 ? <li className="py-2 text-muted-foreground">No rental cars yet.</li> : null}
            </ul>
          </Section>
        </div>
      </div>
      <div className="mt-4">
        <Section title="Fleet labels">
          <p className="text-xs text-muted-foreground">A car or driver can switch fleet only when it is free (no active trips, assignments or agreements).</p>
          <FleetLabelManager
            vehicles={(allVehicles.data ?? []).map((v) => ({ id: v.id, name: `${v.name}${v.registration_number ? ` · ${v.registration_number}` : ""}`, fleet_label: v.fleet_label }))}
            drivers={(allDrivers.data ?? []).map((d) => ({ id: d.id, name: d.full_name, fleet_label: d.fleet_label }))}
          />
        </Section>
      </div>
    </div>
  );
}
