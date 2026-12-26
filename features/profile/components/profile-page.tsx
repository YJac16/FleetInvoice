"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { AdminLoading } from "@/components/admin/admin-loading";
import { BusyButton } from "@/components/ui/busy-button";
import { DisplaySection } from "@/features/settings/components/display-section";
import { TwoStepLogin } from "@/features/settings/components/two-step-login";
import { DriverThemeControl } from "@/features/driver-portal/components/driver-theme-control";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { TextField } from "@/components/forms/form-fields";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NotificationSection } from "@/features/notifications/components/notification-preferences";
import { useOrg } from "@/components/layout/org-context";
import { DashboardSettingsSlot } from "@/features/dashboard/components/dashboard-settings-slot";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import {
  getMyEmployeeRecord,
  getProfile,
  syncDriverSelfContact,
  updateMyEmployeeHome,
  updateProfile,
  uploadAvatar,
} from "@/services/profile.service";
import { signOut } from "@/services/auth.service";
import { useDriverPresence } from "@/features/driver-portal/hooks/use-driver-heartbeat";
import { removeThisDevice } from "@/lib/push/client";
import { getErrorMessage } from "@/utils/errors";
import { queryKeys } from "@/utils/query";

const profileSchema = z.object({
  full_name: z.string().min(2, "Enter your full name"),
  phone: z.string().optional(),
  home_address: z.string().optional(),
});

type ProfileValues = z.infer<typeof profileSchema>;

type ProfilePageProps = {
  variant?: "ops" | "employee" | "driver";
  /** Inside another page (Settings > My account): no page header. */
  embedded?: boolean;
};

function initials(name: string | null | undefined, email: string | null) {
  if (name?.trim()) {
    return name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("");
  }
  return (email?.[0] ?? "U").toUpperCase();
}

export function ProfilePage({ variant = "ops", embedded = false }: ProfilePageProps) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const organisationId = useActiveOrgId();
  const fileRef = useRef<HTMLInputElement>(null);
  const { activeRole, isPlatformOwner } = useOrg();
  const { markSigningOut } = useDriverPresence();
  const showHome = variant === "employee";
  // Company managers and employees keep Profile, Password and Theme only.
  const showDashboardSlot =
    variant === "driver" ||
    (variant === "ops" &&
      (isPlatformOwner ||
        activeRole === "organisation_admin" ||
        activeRole === "manager" ||
        activeRole === "dispatcher" ||
        activeRole === "supervisor"));

  const profileQuery = useQuery({
    queryKey: queryKeys.profile,
    queryFn: getProfile,
  });

  const employeeQuery = useQuery({
    queryKey: organisationId
      ? queryKeys.myEmployee(organisationId)
      : ["my-employee", "none"],
    queryFn: () => getMyEmployeeRecord(organisationId!),
    enabled: Boolean(organisationId) && showHome,
  });

  const form = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: { full_name: "", phone: "", home_address: "" },
  });

  useEffect(() => {
    if (!profileQuery.data) return;
    form.reset({
      full_name: profileQuery.data.full_name ?? "",
      phone: profileQuery.data.phone ?? "",
      home_address: employeeQuery.data?.home_address ?? "",
    });
  }, [profileQuery.data, employeeQuery.data, form]);

  const updateMutation = useMutation({
    mutationFn: async (values: ProfileValues) => {
      await updateProfile({
        full_name: values.full_name.trim(),
        phone: values.phone?.trim() || null,
      });
      if (variant === "driver" && organisationId) {
        await syncDriverSelfContact({
          organisationId,
          fullName: values.full_name.trim(),
          phone: values.phone?.trim() || null,
        });
      }
      if (showHome && organisationId) {
        await updateMyEmployeeHome({
          organisationId,
          homeAddress: values.home_address?.trim() || null,
        });
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.profile });
      if (organisationId) {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.myEmployee(organisationId),
        });
      }
      toast.success("Profile updated");
      if (variant === "driver") {
        router.refresh();
      }
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const avatarMutation = useMutation({
    mutationFn: (file: File) => uploadAvatar(file),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.profile });
      toast.success("Photo updated");
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const profile = profileQuery.data;

  async function handleSignOut() {
    try {
      if (variant === "driver") {
        // Same sequence the driver header used to run: mark presence, drop this device's push subscription.
        markSigningOut();
        await removeThisDevice();
      }
      await signOut();
      router.replace("/login");
      router.refresh();
    } catch (error) {
      toast.error(getErrorMessage(error, "Unable to sign out"));
    }
  }

  return (
    <div>
      {embedded ? null : <PageHeader
        title="Profile"
        description={
          variant === "employee"
            ? "Update your photo, phone, and home address for pickups."
            : variant === "driver"
              ? "Update your photo and phone number."
              : "Update your personal details."
        }
      />}

      {profileQuery.isLoading ? (
        variant === "ops" ? (
          <AdminLoading label="Loading profile" rows={3} />
        ) : (
          <LoadingSkeleton rows={3} />
        )
      ) : (
        <div className="max-w-2xl space-y-6">
          <h2 className="font-sans text-base font-semibold">Profile</h2>
          <div className="flex items-center gap-4">
            <Avatar className="size-20">
              {profile?.avatar_url ? (
                <AvatarImage src={profile.avatar_url} alt="" />
              ) : null}
              <AvatarFallback className="text-lg">
                {initials(profile?.full_name, profile?.email ?? null)}
              </AvatarFallback>
            </Avatar>
            <div className="space-y-2">
              <Label htmlFor="avatar-upload">Profile photo</Label>
              <input
                id="avatar-upload"
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) avatarMutation.mutate(file);
                  e.target.value = "";
                }}
              />
              {variant === "ops" ? (
                <BusyButton
                  type="button"
                  variant="outline"
                  size="sm"
                  pending={avatarMutation.isPending}
                  pendingLabel="Uploading…"
                  onClick={() => fileRef.current?.click()}
                >
                  Change photo
                </BusyButton>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={avatarMutation.isPending}
                  onClick={() => fileRef.current?.click()}
                >
                  {avatarMutation.isPending ? "Uploading…" : "Change photo"}
                </Button>
              )}
            </div>
          </div>

          <form
            className="space-y-4"
            onSubmit={form.handleSubmit((values) =>
              updateMutation.mutate(values)
            )}
          >
            <TextField
              control={form.control}
              name="full_name"
              label="Full name"
            />
            <TextField control={form.control} name="phone" label="Phone" />
            {showHome ? (
              <TextField
                control={form.control}
                name="home_address"
                label="Home address"
                placeholder="Street, suburb, city"
              />
            ) : null}
            <p className="text-sm text-muted-foreground">
              Signed in as{" "}
              <span className="text-foreground">
                {profileQuery.data?.email ?? "—"}
              </span>
            </p>
            {variant === "ops" ? (
              <BusyButton
                type="submit"
                pending={updateMutation.isPending}
                pendingLabel="Saving…"
              >
                Save changes
              </BusyButton>
            ) : (
              <Button type="submit" disabled={updateMutation.isPending}>
                {updateMutation.isPending ? "Saving…" : "Save changes"}
              </Button>
            )}
          </form>

          <section aria-labelledby="settings-password-h" className="space-y-1 border-t pt-4">
            <h2 id="settings-password-h" className="font-sans text-base font-semibold">
              Password
            </h2>
            <p className="text-sm text-muted-foreground">
              <Link
                href="/forgot-password"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Change password
              </Link>{" "}
              (we email you a reset link).
            </p>
          </section>

          {showDashboardSlot ? <TwoStepLogin /> : null}

          {/* Only roles with alert types of their own see this (office roles, drivers). */}
          <NotificationSection mode="user" />

          {showDashboardSlot ? (
            <DisplaySection audience={variant === "driver" ? "driver" : "office"} />
          ) : (
            <section aria-labelledby="settings-theme-h" className="space-y-2 border-t pt-4">
              <h2 id="settings-theme-h" className="font-sans text-base font-semibold">
                Theme
              </h2>
              <DriverThemeControl />
            </section>
          )}

          {showDashboardSlot ? (
            <DashboardSettingsSlot audience={variant === "driver" ? "driver" : "office"} />
          ) : null}

          {variant === "driver" ? (
            <section aria-labelledby="settings-docs-h" className="space-y-1 border-t pt-4">
              <h2 id="settings-docs-h" className="font-sans text-base font-semibold">
                My documents
              </h2>
              <Link
                href="/driver/documents"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Open my documents
              </Link>
            </section>
          ) : null}

          <div className="flex items-center justify-between gap-3 border-t pt-4" data-testid="profile-signout">
            <span className="text-sm text-muted-foreground">Signed out users return to the login page.</span>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => void handleSignOut()}
            >
              Sign out
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
