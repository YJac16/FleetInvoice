import { DEMO_ORG_SLUG, isDemoEmail } from "@/lib/demo/accounts";
import { isDemoEnabled } from "@/lib/demo/guard";
import { isDemoPlanCode } from "@/lib/demo/plans";
import { createClient } from "@/lib/supabase/server";

import { DemoPlanSwitcherPanel } from "./plan-switcher-panel";

/**
 * DEMO ONLY. Renders nothing unless the demo guard passes (DEMO_MODE=true AND
 * the demo Supabase project ref) and the viewer is a demo account. On live
 * this returns null without touching the database.
 */
export async function DemoPlanSwitcher() {
  if (!isDemoEnabled()) return null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isDemoEmail(user.email)) return null;

  let current: string | null = null;
  try {
    const { data: org } = await supabase
      .from("organisations")
      .select("id")
      .eq("slug", DEMO_ORG_SLUG)
      .maybeSingle();
    const orgId = (org as { id?: string } | null)?.id;
    if (orgId) {
      const { data } = await supabase
        .from("subscriptions")
        .select("plans(code)")
        .eq("organisation_id", orgId)
        .maybeSingle();
      const plans = (data as { plans?: { code?: string } | { code?: string }[] | null } | null)?.plans;
      current = (Array.isArray(plans) ? plans[0]?.code : plans?.code) ?? null;
    }
  } catch {
    current = null;
  }

  return <DemoPlanSwitcherPanel current={isDemoPlanCode(current) ? current : null} />;
}
