"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { Label } from "@/components/ui/label";
import { DriverThemeControl } from "@/features/driver-portal/components/driver-theme-control";
import { MY_PREFERENCES_KEY } from "@/features/settings/components/preferences-applier";
import {
  DEFAULT_PREFS,
  landingOptions,
  resolveLandingPath,
  type TableDensity,
  type UserPrefs,
} from "@/features/settings/lib/user-preferences";
import { cn } from "@/lib/utils";
import { getMyPreferences, saveMyPreferences } from "@/services/user-preferences.service";
import { getErrorMessage } from "@/utils/errors";

/**
 * My account > Display: theme, table density and (office roles) default landing page. Saved on the
 * user's own user_preferences row; PreferencesApplier applies them. Drivers get theme only.
 */
export function DisplaySection({ audience }: { audience: "office" | "driver" }) {
  const qc = useQueryClient();
  const { activeRole, isPlatformOwner, entitledModules } = useOrg();
  const q = useQuery({ queryKey: MY_PREFERENCES_KEY, queryFn: getMyPreferences, staleTime: Infinity, retry: false });
  const prefs: UserPrefs = q.data ?? DEFAULT_PREFS;

  const save = useMutation({
    mutationFn: (patch: Partial<UserPrefs>) => saveMyPreferences(patch),
    onMutate: (patch) => {
      qc.setQueryData<UserPrefs>(MY_PREFERENCES_KEY, (old) => ({ ...(old ?? DEFAULT_PREFS), ...patch }));
    },
    onSuccess: () => toast.success("Display preference saved"),
    onError: async (e) => {
      toast.error(getErrorMessage(e));
      await qc.invalidateQueries({ queryKey: MY_PREFERENCES_KEY });
    },
  });

  const ctx = { role: activeRole, isPlatformOwner, entitledModules };
  const options = audience === "office" ? landingOptions(ctx) : [];
  const landing = resolveLandingPath(prefs.default_landing_path, ctx) ?? "";

  return (
    <section aria-labelledby="settings-display-h" className="space-y-4 border-t pt-4" data-testid="display-section">
      <h2 id="settings-display-h" className="font-sans text-base font-semibold">Display</h2>

      <div className="space-y-2">
        <p className="text-sm font-medium" id="display-theme-label">Theme</p>
        <DriverThemeControl onChoose={(theme) => save.mutate({ theme })} />
      </div>

      {audience === "office" ? (
        <>
          <div className="space-y-2">
            <p className="text-sm font-medium" id="display-density-label">Table density</p>
            <div role="group" aria-labelledby="display-density-label" className="inline-flex max-w-full flex-wrap rounded-lg border bg-muted p-0.5">
              {(["comfortable", "compact"] as TableDensity[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={prefs.table_density === d}
                  className={cn(
                    "inline-flex min-h-11 items-center rounded-md px-3 text-xs font-medium capitalize",
                    prefs.table_density === d ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  )}
                  onClick={() => prefs.table_density !== d && save.mutate({ table_density: d })}
                >
                  {d}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Compact tightens the row height in tables.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="display-landing" className="text-sm font-medium">Default landing page</Label>
            <select
              id="display-landing"
              value={landing}
              onChange={(e) => save.mutate({ default_landing_path: e.target.value || null })}
              className="flex min-h-11 w-full max-w-sm rounded-lg border border-input bg-background px-3 text-sm"
            >
              <option value="">Dashboard (default)</option>
              {options.filter((o) => o.href !== "/dashboard").map((o) => (
                <option key={o.href} value={o.href}>{o.title}</option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">Opens when you sign in. Only pages your role can open are listed.</p>
          </div>
        </>
      ) : null}
    </section>
  );
}
