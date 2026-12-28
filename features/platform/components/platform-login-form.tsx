"use client";

import { Server } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isSupabaseConfigured } from "@/lib/env";
import { signInWithPassword, signOut } from "@/services/auth.service";
import { pendingSignInFactor, verifyTotpCode } from "@/services/mfa.service";
import { getAuthErrorMessage } from "@/utils/errors";

/** Standalone Developer Hub sign-in: email + password (+ authenticator code when enabled). No link into the client app. */
export function PlatformLoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  function done() {
    router.replace("/platform");
    router.refresh();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!isSupabaseConfigured()) {
      toast.error("Supabase is not configured.");
      return;
    }
    setBusy(true);
    try {
      if (factorId) {
        await verifyTotpCode(factorId, code);
        done();
        return;
      }
      await signInWithPassword(email.trim(), password, true);
      const pending = await pendingSignInFactor().catch(() => null);
      if (pending) {
        setFactorId(pending);
        return;
      }
      done();
    } catch (error) {
      toast.error(getAuthErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function cancelCode() {
    setFactorId(null);
    setCode("");
    try {
      await signOut();
    } catch {
      // already signed out
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center overflow-x-clip bg-background px-4 py-12">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground">
            <Server className="size-6" aria-hidden />
          </span>
          <h1 className="text-2xl font-semibold tracking-tight">GoOps Developer Hub</h1>
          <p className="text-sm text-muted-foreground">Restricted access. Sign in to continue.</p>
        </div>

        <form onSubmit={submit} className="space-y-4 rounded-2xl border bg-card p-5" data-testid="platform-login-form">
          {factorId ? (
            <div className="space-y-1.5">
              <Label htmlFor="pl-code">6-digit code</Label>
              <Input
                id="pl-code"
                className="h-11 font-mono tracking-widest"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="pl-email">Email</Label>
                <Input id="pl-email" type="email" autoComplete="email" required className="h-11" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pl-password">Password</Label>
                <Input id="pl-password" type="password" autoComplete="current-password" required className="h-11" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
            </>
          )}
          <Button type="submit" className="h-11 w-full" disabled={busy || (factorId ? code.length !== 6 : !email || !password)}>
            {busy ? "Signing in…" : factorId ? "Verify" : "Sign in"}
          </Button>
          {factorId ? (
            <Button type="button" variant="ghost" className="w-full" onClick={() => void cancelCode()}>
              Start over
            </Button>
          ) : null}
        </form>
      </div>
    </main>
  );
}
