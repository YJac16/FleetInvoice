"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { BusyButton } from "@/components/ui/busy-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  companyFromRow,
  companyPatch,
  countDriversMissingExpiry,
  countVehiclesMissingExpiry,
  EMPTY_COMPANY,
  type CompanyProfile,
} from "@/features/settings/lib/completeness";
import { listEntitledModules, getOrganisationSubscription } from "@/services/subscriptions.service";
import { getDriverExpiryRows, getOrgCompanyRow, getVehicleExpiryRows, patchOrgCompany } from "@/services/org-company.service";
import { MODULE_LABELS } from "@/lib/plans";
import { getErrorMessage } from "@/utils/errors";

/** Clean collapsible card (native details: keyboard and phone friendly, no extra deps). */
export function CollapsibleCard({ id, title, summary, children, defaultOpen = false, wide = false }: { id: string; title: string; summary?: string; children: ReactNode; defaultOpen?: boolean; wide?: boolean }) {
  return (
    <details open={defaultOpen} className={`group w-full ${wide ? "max-w-5xl" : "max-w-2xl"} rounded-xl border bg-card text-card-foreground`} data-testid={`card-${id}`}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block font-sans text-base font-semibold">{title}</span>
          {summary ? <span className="block text-sm text-muted-foreground">{summary}</span> : null}
        </span>
        <ChevronDown className="size-4 shrink-0 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="space-y-4 border-t px-4 py-4">{children}</div>
    </details>
  );
}

export function CompanyProfileCard({ organisationId, slug }: { organisationId: string; slug: string | undefined }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["org-company", organisationId], queryFn: () => getOrgCompanyRow(organisationId) });
  const [v, setV] = useState<CompanyProfile>(EMPTY_COMPANY);
  useEffect(() => {
    if (q.isSuccess) setV(companyFromRow(q.data));
  }, [q.isSuccess, q.data]);
  const save = useMutation({
    mutationFn: () => patchOrgCompany(organisationId, companyPatch(v)),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["org-company", organisationId] });
      toast.success("Company details saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const set = (k: keyof CompanyProfile) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <CollapsibleCard id="company" title="Company details" summary="Legal name, registration, VAT and contact. Printed invoices use the supplier block below, not this." defaultOpen>
      <div className="space-y-2">
        <Label htmlFor="org-slug">Slug</Label>
        <Input id="org-slug" value={slug ?? ""} readOnly className="min-h-11 bg-muted/40 font-mono" aria-describedby="org-slug-help" />
        <p id="org-slug-help" className="text-xs text-muted-foreground">Used in links. Read only.</p>
      </div>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="co-legal">Legal name</Label><Input id="co-legal" className="min-h-11" value={v.company_legal_name} onChange={set("company_legal_name")} /></div>
          <div className="space-y-2"><Label htmlFor="co-reg">Registration number</Label><Input id="co-reg" className="min-h-11" value={v.company_registration_number} onChange={set("company_registration_number")} /></div>
          <div className="space-y-2"><Label htmlFor="co-vat">VAT number</Label><Input id="co-vat" className="min-h-11" inputMode="numeric" value={v.company_vat_number} onChange={set("company_vat_number")} /></div>
          <div className="space-y-2"><Label htmlFor="co-phone">Phone</Label><Input id="co-phone" type="tel" className="min-h-11" value={v.company_phone} onChange={set("company_phone")} /></div>
          <div className="space-y-2 sm:col-span-2"><Label htmlFor="co-email">Email</Label><Input id="co-email" type="email" className="min-h-11" value={v.company_email} onChange={set("company_email")} /></div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="co-address">Address (one line per row)</Label>
          <Textarea id="co-address" rows={4} value={v.company_address_lines} onChange={set("company_address_lines")} />
        </div>
        <BusyButton type="submit" className="min-h-11" pending={save.isPending} pendingLabel="Saving…" disabled={q.isLoading}>Save company details</BusyButton>
      </form>
    </CollapsibleCard>
  );
}

export function CurrentPlanCard({ organisationId }: { organisationId: string }) {
  const sub = useQuery({ queryKey: ["org-plan", organisationId], queryFn: () => getOrganisationSubscription(organisationId) });
  const mods = useQuery({ queryKey: ["org-plan-modules", organisationId], queryFn: () => listEntitledModules(organisationId), enabled: Boolean(sub.data) });
  const plan = sub.data?.plans?.name;
  return (
    <CollapsibleCard id="plan" title="Current plan" summary={sub.isLoading ? "Loading…" : sub.data ? `${plan ?? "Plan"} · ${sub.data.status}` : "No plan"}>
      {sub.isLoading ? null : !sub.data ? (
        <p className="text-sm text-muted-foreground">No plan</p>
      ) : (
        <dl className="space-y-3 text-sm">
          <div><dt className="text-xs text-muted-foreground">Plan</dt><dd className="font-medium">{plan ?? "Unknown"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Status</dt><dd className="font-medium capitalize">{sub.data.status.replace(/_/g, " ")}</dd></div>
          <div>
            <dt className="text-xs text-muted-foreground">Included modules</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {(mods.data ?? []).map((m) => (
                <span key={m} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">{MODULE_LABELS[m] ?? m}</span>
              ))}
            </dd>
          </div>
        </dl>
      )}
    </CollapsibleCard>
  );
}

function countLabel(n: number, one: string, many: string) {
  return n === 0 ? "All have the dates we check" : `${n} ${n === 1 ? one : many}`;
}

export function DriversCompletenessCard({ organisationId }: { organisationId: string }) {
  const q = useQuery({ queryKey: ["org-drivers-completeness", organisationId], queryFn: () => getDriverExpiryRows(organisationId) });
  const n = q.data ? countDriversMissingExpiry(q.data) : null;
  return (
    <CollapsibleCard id="drivers" title="Drivers" summary={n === null ? "Loading…" : countLabel(n, "driver missing licence or PrDP expiry", "drivers missing licence or PrDP expiry")}>
      <p className="text-sm text-muted-foreground" data-testid="drivers-count">
        {n === null ? "Loading…" : n === 0 ? "Every driver has a licence and PrDP expiry date." : `${n} ${n === 1 ? "driver is" : "drivers are"} missing a licence or PrDP expiry date.`}
      </p>
      <Link href="/drivers" className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">Open Drivers</Link>
    </CollapsibleCard>
  );
}

export function VehiclesCompletenessCard({ organisationId }: { organisationId: string }) {
  const q = useQuery({ queryKey: ["org-vehicles-completeness", organisationId], queryFn: () => getVehicleExpiryRows(organisationId) });
  const n = q.data ? countVehiclesMissingExpiry(q.data.vehicles, q.data.docs) : null;
  return (
    <CollapsibleCard id="vehicles" title="Vehicles" summary={n === null ? "Loading…" : countLabel(n, "vehicle missing a licence disc, permit or insurance expiry", "vehicles missing a licence disc, permit or insurance expiry")}>
      <p className="text-sm text-muted-foreground" data-testid="vehicles-count">
        {n === null ? "Loading…" : n === 0 ? "Every vehicle has a licence disc, operating permit and insurance expiry date." : `${n} ${n === 1 ? "vehicle is" : "vehicles are"} missing a licence disc, operating permit or insurance expiry date.`}
      </p>
      <Link href="/vehicles" className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">Open Vehicles</Link>
    </CollapsibleCard>
  );
}
