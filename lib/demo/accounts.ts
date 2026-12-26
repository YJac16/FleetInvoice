import "server-only";

import type { AppRole } from "@/lib/constants";

/** Organisation slug of the demo org (Cape Shuttle Ops). */
export const DEMO_ORG_SLUG = "cape-shuttle-ops";

export type DemoAccount = {
  role: AppRole;
  label: string;
  email: string;
};

/**
 * Pre-seeded demo accounts (exist only on the demo Supabase project).
 * Fixed allowlist: the switcher can only ever sign in as one of these. The
 * 5 active GoOps roles only: Employee and Client portal stay disabled.
 */
export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { role: "organisation_admin", label: "Admin", email: "demo-admin@example.com" },
  { role: "manager", label: "Ops manager", email: "demo-ops-manager@example.com" },
  { role: "dispatcher", label: "Dispatcher", email: "demo-dispatcher@example.com" },
  { role: "supervisor", label: "Supervisor", email: "demo-supervisor@example.com" },
  { role: "driver", label: "Driver", email: "demo-driver@example.com" },
];

/**
 * Extra demo sign-ins that may use the switcher (view it and switch into any
 * DEMO_ACCOUNTS role). They have no mapped role of their own, so they are never
 * offered as a switch target. DEMO ONLY: every consumer is behind isDemoEnabled().
 */
export const DEMO_SWITCHER_EXTRA_EMAILS: readonly string[] = ["demo@goops.co.za"];

export function isDemoEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalised = email.trim().toLowerCase();
  return (
    DEMO_ACCOUNTS.some((a) => a.email === normalised) ||
    DEMO_SWITCHER_EXTRA_EMAILS.includes(normalised)
  );
}

export function findDemoAccountByRole(role: unknown): DemoAccount | null {
  if (typeof role !== "string") return null;
  return DEMO_ACCOUNTS.find((a) => a.role === role) ?? null;
}

export function findDemoAccountByEmail(email: unknown): DemoAccount | null {
  if (typeof email !== "string") return null;
  const normalised = email.trim().toLowerCase();
  return DEMO_ACCOUNTS.find((a) => a.email === normalised) ?? null;
}

export type DemoRoleOption = Pick<DemoAccount, "role" | "label">;

export function demoRoleOptions(): DemoRoleOption[] {
  return DEMO_ACCOUNTS.map(({ role, label }) => ({ role, label }));
}
