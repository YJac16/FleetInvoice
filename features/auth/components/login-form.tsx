"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { TextField } from "@/components/forms/form-fields";
import {
  loginSchema,
  type LoginValues,
} from "@/features/auth/schemas/auth";
import { signInWithPassword, signOut } from "@/services/auth.service";
import { pendingSignInFactor, verifyTotpCode } from "@/services/mfa.service";
import { Input } from "@/components/ui/input";
import { getAuthErrorMessage } from "@/utils/errors";
import { isSupabaseConfigured } from "@/lib/env";
import { sanitizeAppRedirectPath } from "@/lib/auth/safe-redirect";
import { readKeepSignedInPreference } from "@/lib/supabase/auth-persistence";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [submitting, setSubmitting] = useState(false);
  const [keepSignedIn, setKeepSignedIn] = useState(true);
  // Set only for people who turned two-step login on; everyone else never sees the code step.
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");

  function finishSignIn() {
    toast.success("Signed in");
    const redirect = sanitizeAppRedirectPath(searchParams.get("redirect"), "/hub");
    router.replace(redirect);
    router.refresh();
  }

  async function onVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaFactorId) return;
    setSubmitting(true);
    try {
      await verifyTotpCode(mfaFactorId, mfaCode);
      finishSignIn();
    } catch (error) {
      toast.error(getAuthErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  async function onCancelCode() {
    setMfaFactorId(null);
    setMfaCode("");
    try {
      await signOut();
    } catch {
      // already signed out
    }
  }

  useEffect(() => {
    setKeepSignedIn(readKeepSignedInPreference());
  }, []);

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  async function onSubmit(values: LoginValues) {
    if (!isSupabaseConfigured()) {
      toast.error("Supabase is not configured. Add credentials to .env.local.");
      return;
    }

    setSubmitting(true);
    try {
      await signInWithPassword(values.email, values.password, keepSignedIn);
      const factorId = await pendingSignInFactor().catch(() => null);
      if (factorId) {
        setMfaFactorId(factorId);
        return;
      }
      finishSignIn();
    } catch (error) {
      toast.error(getAuthErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="w-full max-w-md space-y-4">
      {!isSupabaseConfigured() ? (
        <div
          role="alert"
          className="space-y-1 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <p className="font-medium">Supabase is not configured</p>
          <p className="text-destructive/90">
            Set <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> in{" "}
            <code className="font-mono">.env.local</code>, then restart the dev
            server. In your Supabase project, also add{" "}
            <code className="font-mono">http://localhost:3000/auth/callback</code>{" "}
            under Auth → URL Configuration → Redirect URLs.
          </p>
        </div>
      ) : null}
      <Card className="w-full rounded-2xl border-border/80 shadow-none">
        <CardHeader className="space-y-2">
          <CardTitle className="font-sans font-semibold text-3xl">Sign in</CardTitle>
          <CardDescription>
            Invite-only access. Use the credentials from your organisation invitation.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {mfaFactorId ? (
            <form className="space-y-4" onSubmit={onVerifyCode} data-testid="login-code-step">
              <p className="text-sm text-muted-foreground">Enter the 6-digit code from your authenticator app.</p>
              <div className="space-y-1.5">
                <Label htmlFor="login-totp" className="text-sm">6-digit code</Label>
                <Input id="login-totp" className="min-h-11 font-mono tracking-widest" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={mfaCode} onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))} />
              </div>
              <Button type="submit" className="w-full" disabled={submitting || mfaCode.length !== 6}>
                {submitting ? "Checking…" : "Verify"}
              </Button>
              <Button type="button" variant="ghost" className="w-full" onClick={() => void onCancelCode()}>Back to sign in</Button>
            </form>
          ) : (
          <form className="space-y-4" onSubmit={form.handleSubmit(onSubmit)}>
            <TextField
              control={form.control}
              name="email"
              label="Email"
              type="email"
            />
            <TextField
              control={form.control}
              name="password"
              label="Password"
              type="password"
              autoComplete="current-password"
              revealable
            />
            <div className="flex items-center gap-2">
              <Checkbox
                id="keep-signed-in"
                checked={keepSignedIn}
                onCheckedChange={(value) => setKeepSignedIn(value === true)}
              />
              <Label
                htmlFor="keep-signed-in"
                className="text-sm font-normal text-muted-foreground"
              >
                Keep signed in
              </Label>
            </div>
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>
          )}
          <p className="mt-4 text-center text-sm text-muted-foreground">
            <Link href="/forgot-password" className="underline-offset-4 hover:underline">
              Forgot password?
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
