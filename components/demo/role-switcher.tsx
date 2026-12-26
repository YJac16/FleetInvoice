import "server-only";

import {
  demoRoleOptions,
  findDemoAccountByEmail,
  isDemoEmail,
} from "@/lib/demo/accounts";
import { isDemoEnabled } from "@/lib/demo/guard";
import { createClient } from "@/lib/supabase/server";

import { DemoRoleSwitcherPanel } from "./role-switcher-panel";

/**
 * DEMO ONLY. Renders nothing unless the demo guard passes (DEMO_MODE=true AND
 * the demo Supabase project ref) and the viewer is a mapped demo account.
 */
export async function DemoRoleSwitcher() {
  if (!isDemoEnabled()) return null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isDemoEmail(user.email)) return null;
  // Extra demo sign-ins (e.g. demo@goops.co.za) have no mapped role: no current role.
  const account = findDemoAccountByEmail(user.email);

  return (
    <DemoRoleSwitcherPanel
      options={demoRoleOptions()}
      currentEmail={user.email ?? ""}
      currentRole={account?.role}
    />
  );
}
