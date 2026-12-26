"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  currentEndpoint,
  enablePhoneNotifications,
  readPushEnv,
  registerServiceWorker,
  removeThisDevice,
  type PushDevice,
} from "@/lib/push/client";
import {
  IOS_HOME_SCREEN_HINT,
  PUSH_DENIED_HINT,
  PUSH_UNSUPPORTED_HINT,
  formatDeviceDate,
  pushSupport,
  type PushSupport,
} from "@/lib/push/support";

type DevicesResponse = { configured?: boolean; devices?: PushDevice[] };

async function fetchDevices(): Promise<DevicesResponse> {
  const res = await fetch("/api/push/devices", { credentials: "same-origin" });
  if (!res.ok) throw new Error("Could not load devices");
  return (await res.json()) as DevicesResponse;
}

async function send(method: string, url: string, body: unknown) {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; configured?: boolean };
  if (!res.ok) throw new Error(data.error ?? "Something went wrong. Try again.");
  return data;
}

/** "Phone notifications" card: shown in My account for every role, drivers included. */
export function PhoneNotificationsCard() {
  const qc = useQueryClient();
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);

  useEffect(() => {
    const env = readPushEnv();
    const s = pushSupport(env);
    setSupport(s);
    if (s === "ready" || s === "denied") {
      void (async () => {
        if (env.permission === "granted") await registerServiceWorker().catch(() => undefined);
        setEndpoint(await currentEndpoint());
      })();
    }
  }, []);

  const devicesQ = useQuery({ queryKey: ["push", "devices"], queryFn: fetchDevices, retry: false, staleTime: 15_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ["push", "devices"] });
  const unavailable = devicesQ.data?.configured === false;
  const devices = devicesQ.data?.devices ?? [];
  const thisDevice = endpoint ? devices.find((d) => d.endpoint === endpoint) : undefined;

  const enable = useMutation({
    mutationFn: enablePhoneNotifications,
    onSuccess: async (r) => {
      if (r.ok) {
        setEndpoint(r.endpoint);
        toast.success("Phone notifications are on for this device");
        await refresh();
      } else if (r.reason === "denied") {
        setSupport("denied");
      } else if (r.reason === "not-configured") {
        toast.error("Phone notifications are not available yet.");
      } else {
        toast.error("Could not turn on phone notifications. Try again.");
      }
    },
    onError: () => toast.error("Could not turn on phone notifications. Try again."),
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) => send("PATCH", "/api/push/devices", v),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: async (d: PushDevice) => {
      if (d.endpoint === endpoint) await removeThisDevice(d.endpoint);
      else await send("POST", "/api/push/unsubscribe", { endpoint: d.endpoint });
    },
    onSuccess: async (_v, d) => {
      if (d.endpoint === endpoint) setEndpoint(null);
      await refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const test = useMutation({
    mutationFn: () => send("POST", "/api/push/test", { endpoint }),
    onSuccess: () => toast.success("Test sent. Check your notifications."),
    onError: (e: Error) => toast.error(e.message),
  });

  if (support === null) return null;

  const canEnable = support === "ready" && !unavailable && !thisDevice;

  return (
    <section aria-labelledby="np-phone-h" className="space-y-3 rounded-lg border border-border bg-card p-3 text-card-foreground">
      <div>
        <h3 id="np-phone-h" className="font-sans text-sm font-semibold">
          Phone notifications
        </h3>
        <p className="text-xs text-muted-foreground">Alerts on your lock screen and in your notification bar. They never include prices or amounts.</p>
      </div>

      {support === "needs-home-screen" ? <p className="text-sm text-muted-foreground">{IOS_HOME_SCREEN_HINT}</p> : null}
      {support === "unsupported" ? <p className="text-sm text-muted-foreground">{PUSH_UNSUPPORTED_HINT}</p> : null}
      {support === "denied" ? (
        <p role="alert" className="text-sm text-destructive">
          {PUSH_DENIED_HINT}
        </p>
      ) : null}
      {unavailable && (support === "ready" || support === "denied") ? (
        <p className="text-sm text-muted-foreground">Phone notifications are not available yet.</p>
      ) : null}

      {canEnable ? (
        <Button type="button" className="min-h-11" disabled={enable.isPending} onClick={() => enable.mutate()}>
          {enable.isPending ? "Turning on…" : "Enable phone notifications"}
        </Button>
      ) : null}

      {!unavailable && devices.length > 0 ? (
        <ul className="divide-y divide-border/60" aria-label="Your devices">
          {devices.map((d) => {
            const mine = d.endpoint === endpoint;
            const label = d.device_label || "Phone";
            return (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {label}
                    {mine ? <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-normal text-primary">This device</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">Added {formatDeviceDate(d.created_at)}</p>
                </div>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <span className="text-muted-foreground">{d.enabled ? "On" : "Off"}</span>
                  <Switch
                    aria-label={`Phone notifications on ${label}`}
                    checked={d.enabled}
                    disabled={toggle.isPending}
                    onCheckedChange={(v) => toggle.mutate({ id: d.id, enabled: v })}
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={remove.isPending}
                  aria-label={`Remove ${label}`}
                  onClick={() => remove.mutate(d)}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {thisDevice?.enabled ? (
        <Button type="button" variant="outline" className="min-h-11" disabled={test.isPending} onClick={() => test.mutate()}>
          {test.isPending ? "Sending…" : "Send test notification"}
        </Button>
      ) : null}
    </section>
  );
}
