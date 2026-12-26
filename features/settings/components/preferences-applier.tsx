"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";

import { useOrg } from "@/components/layout/org-context";
import { resolveLandingPath } from "@/features/settings/lib/user-preferences";
import { getMyPreferences } from "@/services/user-preferences.service";

export const MY_PREFERENCES_KEY = ["my-preferences"] as const;
const LANDING_FLAG = "goops-landing-done";

function useMyPreferences() {
  return useQuery({ queryKey: MY_PREFERENCES_KEY, queryFn: getMyPreferences, staleTime: Infinity, retry: false });
}

/** Applies the saved theme (once per page load) and table density. Renders nothing. */
export function PreferencesApplier() {
  const { data } = useMyPreferences();
  const { setTheme } = useTheme();
  const themeApplied = useRef(false);

  useEffect(() => {
    if (!data) return;
    if (!themeApplied.current) {
      themeApplied.current = true;
      if (data.theme) setTheme(data.theme);
    }
  }, [data, setTheme]);

  useEffect(() => {
    if (!data) return;
    document.documentElement.classList.toggle("density-compact", data.table_density === "compact");
  }, [data]);

  return null;
}

/**
 * Opens the saved landing page once per browser tab session, when the user arrives on /dashboard.
 * Only a route this user can open from the nav is used; anything else is ignored.
 */
export function LandingRedirect() {
  const { data } = useMyPreferences();
  const { activeRole, isPlatformOwner, entitledModules } = useOrg();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!data || pathname !== "/dashboard") return;
    try {
      if (window.sessionStorage.getItem(LANDING_FLAG)) return;
      window.sessionStorage.setItem(LANDING_FLAG, "1");
    } catch {
      return;
    }
    const target = resolveLandingPath(data.default_landing_path, { role: activeRole, isPlatformOwner, entitledModules });
    if (target && target !== "/dashboard") router.replace(target);
  }, [data, pathname, activeRole, isPlatformOwner, entitledModules, router]);

  return null;
}
