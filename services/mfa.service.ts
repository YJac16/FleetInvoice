import { createClient } from "@/lib/supabase/client";

export type TotpFactor = { id: string; friendly_name?: string | null; status: "verified" | "unverified" };

/** Own TOTP factors. Verified = two-step login is on. */
export async function listTotpFactors(): Promise<TotpFactor[]> {
  const { data, error } = await createClient().auth.mfa.listFactors();
  if (error) throw error;
  return ((data?.all ?? []) as Array<TotpFactor & { factor_type?: string }>).filter((f) => f.factor_type === "totp");
}

export type TotpEnrolment = { factorId: string; qrCode: string; secret: string };

/** Starts enrolment. Clears any half-finished (unverified) factor first so enrol never collides with it. */
export async function startTotpEnrolment(friendlyName: string): Promise<TotpEnrolment> {
  const supabase = createClient();
  for (const f of await listTotpFactors()) {
    if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName });
  if (error) throw error;
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Confirms a code against a factor (enrolment, sign-in step, or before turning it off). */
export async function verifyTotpCode(factorId: string, code: string): Promise<void> {
  const { error } = await createClient().auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
  if (error) throw error;
}

export async function removeTotpFactor(factorId: string): Promise<void> {
  const { error } = await createClient().auth.mfa.unenroll({ factorId });
  if (error) throw error;
}

/** After a password sign-in: the factor to ask a code for, or null when this user has not turned two-step login on. */
export async function pendingSignInFactor(): Promise<string | null> {
  const supabase = createClient();
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return null;
  if (data.nextLevel !== "aal2" || data.currentLevel === "aal2") return null;
  const verified = (await listTotpFactors()).find((f) => f.status === "verified");
  return verified?.id ?? null;
}
