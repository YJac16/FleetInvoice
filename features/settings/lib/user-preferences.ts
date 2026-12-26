/** Pure helpers for personal display preferences (user_preferences, 00118). No I/O. */
import { MAIN_NAV, SECONDARY_NAV, isNavItemVisible } from "@/lib/navigation";
import type { AppRole } from "@/lib/constants";
import type { AppModule } from "@/lib/entitlements";

export const THEMES = ["light", "dark", "system"] as const;
export type PrefTheme = (typeof THEMES)[number];
export const DENSITIES = ["comfortable", "compact"] as const;
export type TableDensity = (typeof DENSITIES)[number];

export type UserPrefs = {
  theme: PrefTheme | null;
  table_density: TableDensity;
  default_landing_path: string | null;
};
export const DEFAULT_PREFS: UserPrefs = { theme: null, table_density: "comfortable", default_landing_path: null };

export function prefsFromRow(row: Record<string, unknown> | null | undefined): UserPrefs {
  if (!row) return { ...DEFAULT_PREFS };
  const theme = (THEMES as readonly unknown[]).includes(row.theme) ? (row.theme as PrefTheme) : null;
  const table_density = row.table_density === "compact" ? "compact" : "comfortable";
  const p = row.default_landing_path;
  return { theme, table_density, default_landing_path: typeof p === "string" && p ? p : null };
}

export type LandingCtx = {
  role: AppRole | null | undefined;
  isPlatformOwner: boolean;
  entitledModules: readonly AppModule[] | "all";
};

/** Pages never offered as a landing page: pricing screens. */
const NEVER_LANDING = new Set(["/rate-cards", "/route-prices", "/pay-rates"]);

/**
 * Routes this user can open from the nav right now (role permission, entitled module, not a hidden
 * route). The only routes a landing page may be chosen from.
 */
export function landingOptions(ctx: LandingCtx): { href: string; title: string }[] {
  return [...MAIN_NAV, ...SECONDARY_NAV]
    .filter((i) => !NEVER_LANDING.has(i.href) && isNavItemVisible(i, ctx))
    .map((i) => ({ href: i.href, title: i.title }));
}

/** The saved landing path if this user can still open it; otherwise null (ignored). */
export function resolveLandingPath(saved: string | null | undefined, ctx: LandingCtx): string | null {
  if (!saved) return null;
  return landingOptions(ctx).some((o) => o.href === saved) ? saved : null;
}
