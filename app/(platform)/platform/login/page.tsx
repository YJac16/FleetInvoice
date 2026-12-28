import { redirect } from "next/navigation";

import { PlatformLoginForm } from "@/features/platform/components/platform-login-form";
import { getSessionContext } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * Public sign-in for the GoOps Developer Hub. An already signed-in platform owner goes
 * straight to /platform. Anyone else sees the form (and, after signing in, a 404 unless
 * they are the platform owner).
 */
export default async function PlatformLoginPage() {
  let isOwner = false;
  try {
    isOwner = (await getSessionContext())?.isPlatformOwner === true;
  } catch {
    isOwner = false;
  }
  if (isOwner) redirect("/platform");
  return <PlatformLoginForm />;
}
