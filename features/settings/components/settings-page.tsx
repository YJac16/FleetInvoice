"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { AdminQueryGate } from "@/components/admin/admin-loading";
import { BusyButton } from "@/components/ui/busy-button";
import { useOrg } from "@/components/layout/org-context";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { TextField } from "@/components/forms/form-fields";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ProfilePage } from "@/features/profile/components/profile-page";
import { cn } from "@/lib/utils";
import {
  organisationSchema,
  type OrganisationValues,
} from "@/features/organisations/schemas/organisation";
import { canReadInvoiceBanking } from "@/features/settings/lib/org-settings-merge";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import {
  getOrganisationWithBanking,
  updateOrgProfile,
} from "@/services/organisations.service";
import { DashboardRoleDefaults } from "@/features/dashboard/components/dashboard-role-defaults";
import { NotificationPreferences } from "@/features/notifications/components/notification-preferences";
import { InvoicesSection } from "@/features/settings/components/invoices-section";
import { CompanyProfileCard, CurrentPlanCard, DriversCompletenessCard, VehiclesCompletenessCard } from "@/features/settings/components/org-profile-extras";
import { CustomFieldsCard, RequiredDocsCard } from "@/features/settings/components/drivers-vehicles-extras";
import { TripRulesCard, WorkshopsCard } from "@/features/settings/components/trips-maintenance-extras";
import { InsightsBrandingCard } from "@/features/settings/components/insights-branding-extras";
import { PricingExtrasCard } from "@/features/settings/components/pricing-extras";
import { RoleModulesCard } from "@/features/settings/components/role-modules-card";
import { RemindersCard, ServiceIntervalsCard } from "@/features/settings/components/reminders-maintenance";
import { UsersPage } from "@/features/users/components/users-page";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import { ServiceLocationsSettings } from "@/features/settings/components/service-locations-settings";
import { getErrorMessage } from "@/utils/errors";
import { queryKeys } from "@/utils/query";

function OrganisationSettings() {
  const { activeRole, isPlatformOwner, canModule } = useOrg();
  const organisationId = useActiveOrgId();
  const bankingAllowed = canReadInvoiceBanking(activeRole, isPlatformOwner);
  const isOrgAdmin = activeRole === "organisation_admin" || isPlatformOwner;
  const queryClient = useQueryClient();

  const orgQuery = useQuery({
    queryKey: organisationId
      ? queryKeys.organisation(organisationId)
      : ["organisations", "none"],
    queryFn: () => getOrganisationWithBanking(organisationId!, bankingAllowed),
    enabled: Boolean(organisationId),
  });

  const form = useForm<OrganisationValues>({
    resolver: zodResolver(organisationSchema),
    defaultValues: { name: "", slug: "" },
  });

  useEffect(() => {
    if (!orgQuery.data) return;
    form.reset({
      name: orgQuery.data.name,
      slug: orgQuery.data.slug,
    });
  }, [orgQuery.data, form]);

  const updateMutation = useMutation({
    // Safe path (00118): organisation_admin may save the name; the slug is not editable here.
    mutationFn: (values: OrganisationValues) =>
      updateOrgProfile(organisationId!, values.name.trim()),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organisation(organisationId!),
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.organisations });
      toast.success("Organisation settings saved");
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  if (!organisationId) {
    return (
      <div>
        <EmptyState
          title="Select an organisation"
          description="Choose an organisation from the switcher to edit settings."
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <AdminQueryGate
        label="Loading settings"
        isLoading={orgQuery.isLoading}
        isFetching={orgQuery.isFetching}
        isError={orgQuery.isError}
        data={orgQuery.data}
        error={orgQuery.error}
        onRetry={() => {
          void orgQuery.refetch();
        }}
        rows={6}
      >
        <>
          <Card className="max-w-2xl">
            <CardHeader>
              <CardTitle>Organisation</CardTitle>
              <CardDescription>
                Name of the active organisation.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-4"
                onSubmit={form.handleSubmit((values) =>
                  updateMutation.mutate(values)
                )}
              >
                <TextField
                  control={form.control}
                  name="name"
                  label="Organisation name"
                />
                <BusyButton
                  type="submit"
                  pending={updateMutation.isPending}
                  pendingLabel="Saving…"
                >
                  Save organisation
                </BusyButton>
              </form>
            </CardContent>
          </Card>

          <CompanyProfileCard organisationId={organisationId} slug={orgQuery.data?.slug} />

          {orgQuery.data ? (
            <InvoicesSection organisation={orgQuery.data} organisationId={organisationId} canEdit={isOrgAdmin} />
          ) : null}

          <div className="space-y-6">
          {isOrgAdmin ? (
            <Card className="max-w-2xl">
              <CardHeader>
                <CardTitle className="font-sans">Notification defaults</CardTitle>
                <CardDescription>
                  Defaults for everyone in the organisation. People can override these on their profile.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <NotificationPreferences mode="org" />
              </CardContent>
            </Card>
          ) : null}

          {isOrgAdmin ? (
            <Card className="max-w-2xl">
              <CardHeader>
                <CardTitle className="font-sans">Dashboard defaults</CardTitle>
                <CardDescription>
                  Choose which cards each role sees first. People can still customise their own dashboard.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DashboardRoleDefaults />
              </CardContent>
            </Card>
          ) : null}
          </div>

          <ServiceLocationsSettings organisationId={organisationId} />

          <CollapsibleCard id="users" wide title="Users" summary="Invite people, change roles, suspend or re-send access.">
            <UsersPage embedded />
          </CollapsibleCard>
          <RoleModulesCard organisationId={organisationId} />
          <RemindersCard organisationId={organisationId} />
          {isPlatformOwner || canModule("maintenance") ? <ServiceIntervalsCard organisationId={organisationId} /> : null}
          <CurrentPlanCard organisationId={organisationId} />
          <DriversCompletenessCard organisationId={organisationId} />
          <VehiclesCompletenessCard organisationId={organisationId} />
          <RequiredDocsCard organisationId={organisationId} />
          <CustomFieldsCard organisationId={organisationId} />
          <TripRulesCard organisationId={organisationId} />
          <InsightsBrandingCard organisationId={organisationId} />
          <PricingExtrasCard organisationId={organisationId} />
          {isPlatformOwner || canModule("maintenance") ? <WorkshopsCard organisationId={organisationId} /> : null}
        </>
      </AdminQueryGate>
    </div>
  );
}

type SettingsTab = "organisation" | "account";

/** Settings shell: Organisation (settings:manage only) and My account (every dashboard role). */
export function SettingsPage() {
  const { can } = useOrg();
  const canManage = can("settings:manage");
  const [picked, setPicked] = useState<SettingsTab | null>(null);
  const tab: SettingsTab = canManage ? (picked ?? "organisation") : "account";
  const tabs: { id: SettingsTab; label: string }[] = [
    ...(canManage ? [{ id: "organisation" as const, label: "Organisation" }] : []),
    { id: "account", label: "My account" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description={
          tab === "organisation"
            ? "Organisation profile, invoice letterhead, and banking details for print."
            : "Your personal details and sign-in."
        }
      />
      {tabs.length > 1 ? (
        <div role="tablist" aria-label="Settings sections" className="grid w-full max-w-sm grid-cols-2 gap-1 rounded-xl bg-muted p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`settings-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`settings-panel-${t.id}`}
              onClick={() => setPicked(t.id)}
              className={cn(
                "min-h-11 rounded-lg px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                tab === t.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      ) : null}
      {/* Every form card in both tabs is capped at max-w-2xl (wide table cards use their own max-w-5xl). */}
      <div
        role="tabpanel"
        id={`settings-panel-${tab}`}
        aria-labelledby={`settings-tab-${tab}`}
        className="[&_[data-slot=card]]:max-w-2xl"
      >
        {tab === "organisation" ? <OrganisationSettings /> : <ProfilePage variant="ops" embedded />}
      </div>
    </div>
  );
}
