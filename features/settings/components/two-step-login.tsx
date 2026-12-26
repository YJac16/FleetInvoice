"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { BusyButton } from "@/components/ui/busy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  listTotpFactors,
  removeTotpFactor,
  startTotpEnrolment,
  verifyTotpCode,
  type TotpEnrolment,
} from "@/services/mfa.service";
import { getErrorMessage } from "@/utils/errors";

const KEY = ["my-totp-factors"] as const;

function CodeField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-sm">6-digit code</Label>
      <Input
        id={id}
        className="min-h-11 max-w-[12rem] font-mono tracking-widest"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
      />
    </div>
  );
}

/** My account > Two-step login. Optional for everyone; nothing requires it. */
export function TwoStepLogin() {
  const qc = useQueryClient();
  const factors = useQuery({ queryKey: KEY, queryFn: listTotpFactors, retry: false });
  const verified = factors.data?.find((f) => f.status === "verified") ?? null;
  const [enrolment, setEnrolment] = useState<TotpEnrolment | null>(null);
  const [code, setCode] = useState("");
  const [turningOff, setTurningOff] = useState(false);

  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const reset = () => {
    setEnrolment(null);
    setTurningOff(false);
    setCode("");
  };

  const start = useMutation({
    mutationFn: () => startTotpEnrolment("GoOps authenticator"),
    onSuccess: (e) => {
      setEnrolment(e);
      setCode("");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const confirm = useMutation({
    mutationFn: () => verifyTotpCode(enrolment!.factorId, code),
    onSuccess: async () => {
      reset();
      await refresh();
      toast.success("Two-step login is on");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const cancel = useMutation({
    mutationFn: async () => {
      if (enrolment) await removeTotpFactor(enrolment.factorId);
    },
    onSettled: async () => {
      reset();
      await refresh();
    },
  });
  const turnOff = useMutation({
    // Removing a verified factor needs a fresh code (the session must be at the second step).
    mutationFn: async () => {
      await verifyTotpCode(verified!.id, code);
      await removeTotpFactor(verified!.id);
    },
    onSuccess: async () => {
      reset();
      await refresh();
      toast.success("Two-step login is off");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  return (
    <section aria-labelledby="settings-2fa-h" className="space-y-3 border-t pt-4" data-testid="two-step-login">
      <h2 id="settings-2fa-h" className="font-sans text-base font-semibold">Two-step login</h2>
      <p className="text-sm text-muted-foreground">
        Optional. Add a code from an authenticator app to your sign-in. Nobody is required to use it.
      </p>

      {factors.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : enrolment ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            confirm.mutate();
          }}
        >
          <p className="text-sm">Scan this QR code with an authenticator app, then enter the code it shows.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enrolment.qrCode} alt="QR code for your authenticator app" className="size-44 rounded-lg border bg-white p-2" />
          <p className="text-xs text-muted-foreground">
            Can’t scan? Enter this key in the app: <code className="break-all font-mono text-foreground" data-testid="totp-secret">{enrolment.secret}</code>
          </p>
          <CodeField id="totp-enrol-code" value={code} onChange={setCode} />
          <div className="flex flex-wrap gap-2">
            <BusyButton type="submit" className="min-h-11" disabled={code.length !== 6} pending={confirm.isPending} pendingLabel="Checking…">
              Turn on
            </BusyButton>
            <Button type="button" variant="outline" className="min-h-11" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              Cancel
            </Button>
          </div>
        </form>
      ) : verified ? (
        turningOff ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              turnOff.mutate();
            }}
          >
            <p className="text-sm">Enter a current code to turn two-step login off.</p>
            <CodeField id="totp-off-code" value={code} onChange={setCode} />
            <div className="flex flex-wrap gap-2">
              <BusyButton type="submit" variant="destructive" className="min-h-11" disabled={code.length !== 6} pending={turnOff.isPending} pendingLabel="Turning off…">
                Turn off
              </BusyButton>
              <Button type="button" variant="outline" className="min-h-11" onClick={reset}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium" data-testid="two-step-status">On: sign-in asks for a code from your authenticator app.</p>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setTurningOff(true)}>Turn off</Button>
          </div>
        )
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-medium" data-testid="two-step-status">Off</p>
          <BusyButton type="button" variant="outline" className="min-h-11" pending={start.isPending} pendingLabel="Starting…" onClick={() => start.mutate()}>
            Set up
          </BusyButton>
        </div>
      )}
    </section>
  );
}
