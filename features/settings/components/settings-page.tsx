"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useForm, type Control } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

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
import { Button } from "@/components/ui/button";
import { ProfilePage } from "@/features/profile/components/profile-page";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import {
  organisationSchema,
  type OrganisationValues,
} from "@/features/organisations/schemas/organisation";
import { canReadInvoiceBanking } from "@/features/settings/lib/org-settings-merge";
import {
  invoicePrintSettingsFromOrganisation,
  invoicePrintSavePayload,
  maskAccountNumber,
} from "@/features/settings/lib/invoice-print-settings-form";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import {
  getOrganisationWithBanking,
  updateInvoiceBanking,
  updateInvoicePrint,
  updateOrgProfile,
} from "@/services/organisations.service";
import {
  removeOrganisationLogo,
  uploadOrganisationLogo,
} from "@/services/org-logo.service";
import { DashboardRoleDefaults } from "@/features/dashboard/components/dashboard-role-defaults";
import { NotificationPreferences } from "@/features/notifications/components/notification-preferences";
import { InvoicePrintPreview } from "@/features/settings/components/invoice-print-preview";
import { CompanyProfileCard, CurrentPlanCard, DriversCompletenessCard, VehiclesCompletenessCard } from "@/features/settings/components/org-profile-extras";
import { RemindersCard, ServiceIntervalsCard } from "@/features/settings/components/reminders-maintenance";
import { UsersPage } from "@/features/users/components/users-page";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import { ServiceLocationsSettings } from "@/features/settings/components/service-locations-settings";
import { getErrorMessage } from "@/utils/errors";
import { queryKeys } from "@/utils/query";

const invoicePrintFormSchema = z.object({
  supplier_name: z.string(),
  supplier_address: z.string(),
  supplier_phone: z.string(),
  supplier_email: z.string(),
  bank: z.string(),
  account_name: z.string(),
  account_number: z.string(),
  branch_code: z.string(),
  account_type: z.string(),
  contact_name: z.string(),
  contact_phone: z.string(),
  contact_email: z.string(),
  vehicle_reg: z.string(),
  driver_label: z.string(),
});

type InvoicePrintFormValues = z.infer<typeof invoicePrintFormSchema>;

const EMPTY_INVOICE_PRINT: InvoicePrintFormValues = {
  supplier_name: "",
  supplier_address: "",
  supplier_phone: "",
  supplier_email: "",
  bank: "",
  account_name: "",
  account_number: "",
  branch_code: "",
  account_type: "",
  contact_name: "",
  contact_phone: "",
  contact_email: "",
  vehicle_reg: "",
  driver_label: "",
};

function AccountNumberField({
  value,
  editing,
  onChange,
  control,
}: {
  value: string;
  editing: boolean;
  onChange: () => void;
  control: Control<InvoicePrintFormValues>;
}) {
  if (editing || !value.trim()) {
    return <TextField control={control} name="account_number" label="Account number" />;
  }
  return (
    <div className="space-y-2">
      <Label htmlFor="account-number-masked">Account number</Label>
      <div className="flex items-center gap-2">
        <output id="account-number-masked" className="flex h-11 min-w-0 flex-1 items-center rounded-lg border bg-muted/40 px-3 font-mono text-sm">
          {maskAccountNumber(value)}
        </output>
        <Button type="button" variant="outline" className="min-h-11" onClick={onChange}>
          Change
        </Button>
      </div>
    </div>
  );
}

function OrganisationSettings() {
  const { activeRole, isPlatformOwner, canModule } = useOrg();
  const organisationId = useActiveOrgId();
  const bankingAllowed = canReadInvoiceBanking(activeRole, isPlatformOwner);
  const isOrgAdmin = activeRole === "organisation_admin" || isPlatformOwner;
  const queryClient = useQueryClient();
  const logoInputRef = useRef<HTMLInputElement>(null);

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

  const invoiceForm = useForm<InvoicePrintFormValues>({
    resolver: zodResolver(invoicePrintFormSchema),
    defaultValues: EMPTY_INVOICE_PRINT,
  });

  useEffect(() => {
    if (!orgQuery.data) return;
    form.reset({
      name: orgQuery.data.name,
      slug: orgQuery.data.slug,
    });
    invoiceForm.reset(
      invoicePrintSettingsFromOrganisation(orgQuery.data)
    );
  }, [orgQuery.data, form, invoiceForm]);

  const previewValues = invoiceForm.watch();
  const [editAccount, setEditAccount] = useState(false);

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

  const invoiceSettingsMutation = useMutation({
    mutationFn: async (values: InvoicePrintFormValues) => {
      const org = orgQuery.data;
      if (!org) throw new Error("Organisation not loaded");
      const payload = invoicePrintSavePayload(values, org.settings ?? {});
      await updateInvoicePrint(organisationId!, payload.invoicePrint, payload.supplier);
      // Banking has its own table; only touch it when a banking field changed.
      const before = invoicePrintSavePayload(
        invoicePrintSettingsFromOrganisation(org),
        org.settings ?? {}
      ).banking;
      if (JSON.stringify(before) !== JSON.stringify(payload.banking)) {
        await updateInvoiceBanking(organisationId!, payload.banking);
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organisation(organisationId!),
      });
      setEditAccount(false);
      toast.success("Invoice print settings saved");
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const logoUploadMutation = useMutation({
    mutationFn: (file: File) => uploadOrganisationLogo(organisationId!, file),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organisation(organisationId!),
      });
      toast.success("Company logo updated");
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const logoRemoveMutation = useMutation({
    mutationFn: () => removeOrganisationLogo(organisationId!),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organisation(organisationId!),
      });
      toast.success("Company logo removed");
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

  const logoUrl = orgQuery.data?.logo_url;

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

          <Card className="max-w-2xl">
            <CardHeader>
              <CardTitle>Company logo</CardTitle>
              <CardDescription>
                Shown on invoice print when uploaded. Without a logo, invoices
                use a text-only supplier header.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-start gap-4">
                {logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={logoUrl}
                    alt="Company logo"
                    className="h-14 w-auto max-w-[200px] rounded border object-contain p-2"
                  />
                ) : (
                  <div className="flex h-14 min-w-[120px] items-center justify-center rounded border border-dashed px-4 text-sm text-muted-foreground">
                    No logo
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="org-logo-upload">Upload logo</Label>
                  <input
                    id="org-logo-upload"
                    ref={logoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) logoUploadMutation.mutate(file);
                      e.target.value = "";
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <BusyButton
                      type="button"
                      variant="outline"
                      size="sm"
                      pending={logoUploadMutation.isPending}
                      pendingLabel="Uploading…"
                      onClick={() => logoInputRef.current?.click()}
                    >
                      {logoUrl ? "Replace logo" : "Upload logo"}
                    </BusyButton>
                    {logoUrl ? (
                      <BusyButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        pending={logoRemoveMutation.isPending}
                        pendingLabel="Removing…"
                        onClick={() => logoRemoveMutation.mutate()}
                      >
                        Remove
                      </BusyButton>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    PNG or JPG, max 2 MB. Stored per organisation.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,42rem)_minmax(0,1fr)] lg:items-start">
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

          <Card className="max-w-2xl">
            <CardHeader>
              <CardTitle>Invoice print</CardTitle>
              <CardDescription>
                Supplier header, banking footer, and default REG NO / DRIVER
                labels for printed invoices.{" "}
                <Link href="/invoices" className="underline">
                  View invoices
                </Link>
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-6"
                onSubmit={invoiceForm.handleSubmit((values) =>
                  invoiceSettingsMutation.mutate(values)
                )}
              >
                <div className="space-y-4">
                  <p className="text-sm font-medium">Supplier header</p>
                  <TextField
                    control={invoiceForm.control}
                    name="supplier_name"
                    label="Supplier name"
                  />
                  <TextField
                    control={invoiceForm.control}
                    name="supplier_address"
                    label="Address"
                    placeholder="One line per row"
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      control={invoiceForm.control}
                      name="supplier_phone"
                      label="Phone"
                    />
                    <TextField
                      control={invoiceForm.control}
                      name="supplier_email"
                      label="Email"
                    />
                  </div>
                </div>

                <div className="space-y-4">
                  <p className="text-sm font-medium">Banking footer</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      control={invoiceForm.control}
                      name="bank"
                      label="Bank"
                    />
                    <TextField
                      control={invoiceForm.control}
                      name="account_type"
                      label="Account type"
                    />
                    <TextField
                      control={invoiceForm.control}
                      name="account_name"
                      label="Account name"
                    />
                    <AccountNumberField
                      value={previewValues.account_number}
                      editing={editAccount}
                      onChange={() => setEditAccount(true)}
                      control={invoiceForm.control}
                    />
                    <TextField
                      control={invoiceForm.control}
                      name="branch_code"
                      label="Branch code"
                    />
                  </div>
                </div>

                <div className="space-y-4">
                  <p className="text-sm font-medium">Contact footer</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      control={invoiceForm.control}
                      name="contact_name"
                      label="Contact name"
                    />
                    <TextField
                      control={invoiceForm.control}
                      name="contact_phone"
                      label="Contact phone"
                    />
                    <TextField
                      control={invoiceForm.control}
                      name="contact_email"
                      label="Contact email"
                    />
                  </div>
                </div>

                <div className="space-y-4">
                  <p className="text-sm font-medium">Print defaults</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      control={invoiceForm.control}
                      name="vehicle_reg"
                      label="REG NO default"
                      placeholder="e.g. GR 11 WP"
                    />
                    <TextField
                      control={invoiceForm.control}
                      name="driver_label"
                      label="DRIVER default"
                      placeholder="e.g. YASEEN"
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Trip invoices override these from assignments when not set.
                  </p>
                </div>

                <BusyButton
                  type="submit"
                  pending={invoiceSettingsMutation.isPending}
                  pendingLabel="Saving…"
                >
                  Save invoice print settings
                </BusyButton>
              </form>
            </CardContent>
          </Card>
          <InvoicePrintPreview
            values={previewValues}
            logoUrl={logoUrl}
            organisationName={orgQuery.data?.name ?? ""}
          />
          </div>

          <ServiceLocationsSettings organisationId={organisationId} />

          <CollapsibleCard id="users" wide title="Users" summary="Invite people, change roles, suspend or re-send access.">
            <UsersPage embedded />
          </CollapsibleCard>
          <RemindersCard organisationId={organisationId} />
          {isPlatformOwner || canModule("maintenance") ? <ServiceIntervalsCard organisationId={organisationId} /> : null}
          <CurrentPlanCard organisationId={organisationId} />
          <DriversCompletenessCard organisationId={organisationId} />
          <VehiclesCompletenessCard organisationId={organisationId} />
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
      <div role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`}>
        {tab === "organisation" ? <OrganisationSettings /> : <ProfilePage variant="ops" embedded />}
      </div>
    </div>
  );
}
