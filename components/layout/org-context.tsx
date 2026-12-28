"use client";

import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { AppRole } from "@/lib/constants";
import { ORG_COOKIE_NAME } from "@/lib/constants";
import {
  ALL_MODULES,
  hasModule,
  type AppModule,
} from "@/lib/entitlements";
import { MATRIX_ROLES, narrowModules } from "@/features/settings/lib/role-modules";
import { hasPermission, type Permission } from "@/lib/permissions";
import { listEntitledModules } from "@/services/subscriptions.service";
import type { MembershipWithOrg, Profile } from "@/types";

type OrgContextValue = {
  profile: Profile;
  memberships: MembershipWithOrg[];
  activeOrganisationId: string | null;
  activeRole: AppRole | null;
  isPlatformOwner: boolean;
  entitledModules: AppModule[];
  /** Server-decided visibility of the Profitability and Platform sidebar links. */
  extraNav: { profitability: boolean; platform: boolean };
  setActiveOrganisationId: (organisationId: string) => void;
  can: (permission: Permission) => boolean;
  canModule: (module: AppModule) => boolean;
};

const OrgContext = createContext<OrgContextValue | null>(null);

type OrgProviderProps = {
  children: ReactNode;
  profile: Profile;
  memberships: MembershipWithOrg[];
  initialOrganisationId: string | null;
  isPlatformOwner: boolean;
  extraNav?: { profitability: boolean; platform: boolean };
};

function writeOrgCookie(organisationId: string) {
  document.cookie = `${ORG_COOKIE_NAME}=${organisationId}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

export function OrgProvider({
  children,
  profile,
  memberships,
  initialOrganisationId,
  isPlatformOwner,
  extraNav = { profitability: false, platform: false },
}: OrgProviderProps) {
  const [activeOrganisationId, setActiveOrganisationIdState] = useState<
    string | null
  >(initialOrganisationId);

  const setActiveOrganisationId = useCallback(
    (organisationId: string) => {
      const allowed = memberships.some(
        (m) => m.organisation_id === organisationId
      );
      if (!allowed && !isPlatformOwner) {
        return;
      }
      setActiveOrganisationIdState(organisationId);
      writeOrgCookie(organisationId);
    },
    [memberships, isPlatformOwner]
  );

  const activeRole =
    memberships.find((m) => m.organisation_id === activeOrganisationId)?.role ??
    null;

  const modulesQuery = useQuery({
    queryKey: activeOrganisationId
      ? ["entitlements", activeOrganisationId]
      : ["entitlements", "none"],
    queryFn: () => listEntitledModules(activeOrganisationId!),
    enabled: Boolean(activeOrganisationId) && !isPlatformOwner,
    staleTime: 60_000,
  });

  // Per-role narrowing (org_settings.feature_role_modules, default off, answered by the server).
  // Only office roles are asked; the answer is [] while the flag is off, so nothing changes today.
  const roleModulesQuery = useQuery({
    queryKey: ["role-modules", activeOrganisationId, activeRole],
    queryFn: async (): Promise<AppModule[]> => {
      const res = await fetch(`/api/org/role-modules?organisationId=${encodeURIComponent(activeOrganisationId!)}`, { cache: "no-store" });
      if (!res.ok) return [];
      const json = (await res.json()) as { disabled?: AppModule[] };
      return Array.isArray(json.disabled) ? json.disabled : [];
    },
    enabled:
      Boolean(activeOrganisationId) &&
      !isPlatformOwner &&
      (MATRIX_ROLES as readonly string[]).includes(activeRole ?? ""),
    staleTime: 60_000,
    retry: false,
  });

  const planModules = modulesQuery.data ?? [];
  const roleDisabled = roleModulesQuery.data;
  const narrowed = useMemo(
    () => narrowModules(planModules, roleDisabled ?? []),
    [planModules, roleDisabled]
  );
  const entitledModules = isPlatformOwner ? ALL_MODULES : narrowed;

  const value = useMemo<OrgContextValue>(
    () => ({
      profile,
      memberships,
      activeOrganisationId,
      activeRole,
      isPlatformOwner,
      entitledModules,
      extraNav,
      setActiveOrganisationId,
      can: (permission) =>
        hasPermission(activeRole, permission, isPlatformOwner),
      canModule: (module) =>
        isPlatformOwner || hasModule(entitledModules, module),
    }),
    [
      profile,
      memberships,
      activeOrganisationId,
      activeRole,
      isPlatformOwner,
      entitledModules,
      extraNav,
      setActiveOrganisationId,
    ]
  );

  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>;
}

export function useOrg() {
  const ctx = useContext(OrgContext);
  if (!ctx) {
    throw new Error("useOrg must be used within OrgProvider");
  }
  return ctx;
}
