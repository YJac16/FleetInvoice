"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { PhoneNotificationsCard } from "@/features/notifications/components/phone-notifications-card";
import {
  ALERT_GROUPS,
  hhmm,
  quietHoursValid,
  resolveChannels,
  resolveSettings,
  typesForRole,
  type Frequency,
  type UserSettings,
} from "@/features/notifications/lib/alert-types";
import {
  getMySettings,
  listMyPrefs,
  listOrgDefaults,
  resetMyPrefs,
  saveMyPref,
  saveMySettings,
  saveOrgDefault,
  setOrgDefaultFrequency,
} from "@/services/notification-preferences.service";
import { getErrorMessage } from "@/utils/errors";

const FIELD =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:text-sm";
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const FREQS: { id: Frequency; label: string }[] = [
  { id: "instant", label: "Instant" },
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "off", label: "Off" },
];

function SwitchRow({
  label,
  name,
  checked,
  inherited,
  onChange,
  disabled,
}: {
  label: string;
  name: string;
  checked: boolean;
  inherited: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">
      <span className="min-w-0">
        {name}
        {inherited ? <span className="ml-1 text-xs text-muted-foreground">(default)</span> : null}
      </span>
      <Switch aria-label={`${label}: ${name}`} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

/**
 * mode "user": a person's own switches and delivery settings (profile page).
 * mode "org": organisation defaults (admin only, /settings).
 */
export function NotificationPreferences({ mode }: { mode: "user" | "org" }) {
  const { profile, activeOrganisationId: orgId, activeRole, isPlatformOwner } = useOrg();
  const userId = profile?.id ?? null;
  const qc = useQueryClient();
  const types = typesForRole(activeRole, isPlatformOwner);
  const enabled = Boolean(orgId && userId);

  const orgRows = useQuery({ queryKey: ["np", "org", orgId], queryFn: () => listOrgDefaults(orgId!), enabled: Boolean(orgId) });
  const userRows = useQuery({
    queryKey: ["np", "user", orgId, userId],
    queryFn: () => listMyPrefs(orgId!, userId!),
    enabled: enabled && mode === "user",
  });
  const settingsQ = useQuery({
    queryKey: ["np", "settings", orgId, userId],
    queryFn: () => getMySettings(orgId!, userId!),
    enabled: enabled && mode === "user",
  });

  const org = orgRows.data ?? [];
  const own = userRows.data ?? [];
  const settings = resolveSettings(settingsQ.data, org);

  const [draft, setDraft] = useState<UserSettings | null>(null);
  useEffect(() => {
    setDraft(null);
  }, [settingsQ.data, orgRows.data]);
  const s: UserSettings = draft ?? settings;
  const patch = (p: Partial<UserSettings>) => setDraft({ ...s, ...p });

  const onDone = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["np"] }),
      qc.invalidateQueries({ queryKey: ["alerts", "prefs"] }),
      qc.invalidateQueries({ queryKey: ["alerts", "org-defaults"] }),
    ]);
  };
  const onError = (e: unknown) => toast.error(getErrorMessage(e));

  const toggle = useMutation({
    mutationFn: async (v: { type: string; inApp: boolean; email: boolean; push: boolean }) => {
      const row = { alert_type: v.type, in_app: v.inApp, email: v.email, push: v.push };
      if (mode === "org") await saveOrgDefault(orgId!, userId!, { ...row, email_frequency: org.find((r) => r.alert_type === v.type)?.email_frequency ?? null });
      else await saveMyPref(orgId!, userId!, row);
    },
    onSuccess: onDone,
    onError,
  });
  const saveSettings = useMutation({
    mutationFn: async () => {
      if (!quietHoursValid(s.quiet_start, s.quiet_end)) throw new Error("Set both quiet hours times, or clear both.");
      if (mode === "org") await setOrgDefaultFrequency(orgId!, userId!, s.email_frequency, typesForRole("organisation_admin").map((t) => t.id));
      else await saveMySettings(orgId!, userId!, s);
    },
    onSuccess: async () => {
      toast.success("Notification settings saved");
      await onDone();
    },
    onError,
  });
  const reset = useMutation({
    mutationFn: () => resetMyPrefs(orgId!, userId!),
    onSuccess: async () => {
      toast.success("Reset to organisation defaults");
      await onDone();
    },
    onError,
  });

  if (!orgId || !userId || types.length === 0) return null;
  if (mode === "org" && activeRole !== "organisation_admin" && !isPlatformOwner) return null;
  const loading = orgRows.isLoading || (mode === "user" && (userRows.isLoading || settingsQ.isLoading));
  const failed = orgRows.isError || userRows.isError || settingsQ.isError;
  const showTime = s.email_frequency === "daily" || s.email_frequency === "weekly";

  return (
    <div className="space-y-5" aria-busy={loading || toggle.isPending}>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          Notification settings could not be loaded. Try again later.
        </p>
      ) : null}

      <div className="space-y-4">
        {ALERT_GROUPS.map((g) => {
          const items = types.filter((t) => t.group === g.id);
          if (items.length === 0) return null;
          return (
            <fieldset key={g.id} className="min-w-0 space-y-1">
              <legend className="font-sans text-xs font-medium tracking-wide text-muted-foreground uppercase">{g.label}</legend>
              {items.map((t) => {
                const c =
                  mode === "org"
                    ? (() => {
                        const r = org.find((x) => x.alert_type === t.id);
                        return { inApp: r?.in_app ?? true, email: r?.email ?? false, push: r?.push ?? false, source: r ? ("org" as const) : ("app" as const) };
                      })()
                    : resolveChannels(t.id, own, org);
                const inherited = c.source !== "user" && mode === "user";
                return (
                  <div key={t.id} className="border-b border-border/60 py-1.5 last:border-0">
                    <p className="text-sm font-medium">{t.label}</p>
                    <SwitchRow
                      label={t.label}
                      name="In app"
                      checked={c.inApp}
                      inherited={inherited}
                      disabled={toggle.isPending || loading}
                      onChange={(v) => toggle.mutate({ type: t.id, inApp: v, email: c.email, push: c.push })}
                    />
                    <SwitchRow
                      label={t.label}
                      name="Email"
                      checked={c.email}
                      inherited={inherited}
                      disabled={toggle.isPending || loading}
                      onChange={(v) => toggle.mutate({ type: t.id, inApp: c.inApp, email: v, push: c.push })}
                    />
                    <SwitchRow
                      label={t.label}
                      name="Phone"
                      checked={c.push}
                      inherited={inherited}
                      disabled={toggle.isPending || loading}
                      onChange={(v) => toggle.mutate({ type: t.id, inApp: c.inApp, email: c.email, push: v })}
                    />
                  </div>
                );
              })}
            </fieldset>
          );
        })}
      </div>

      <fieldset className="space-y-3">
        <legend className="font-sans text-xs font-medium tracking-wide text-muted-foreground uppercase">Email frequency</legend>
        <div role="radiogroup" aria-label="Email frequency" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {FREQS.map((f) => (
            <label
              key={f.id}
              className={`flex min-h-11 cursor-pointer items-center justify-center rounded-lg border px-3 text-sm ${
                s.email_frequency === f.id ? "border-primary bg-primary/10 font-medium" : "border-input"
              }`}
            >
              <input
                type="radio"
                name={`freq-${mode}`}
                className="sr-only"
                checked={s.email_frequency === f.id}
                onChange={() => patch({ email_frequency: f.id })}
              />
              {f.label}
            </label>
          ))}
        </div>
        {mode === "user" && settings.frequencyInherited && !draft ? (
          <p className="text-xs text-muted-foreground">Using the organisation default.</p>
        ) : null}
        {showTime ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {s.email_frequency === "weekly" ? (
              <label className="block space-y-1 text-sm">
                <span>Day</span>
                <select className={FIELD} value={s.digest_weekday} onChange={(e) => patch({ digest_weekday: Number(e.target.value) })}>
                  {WEEKDAYS.map((d, i) => (
                    <option key={d} value={i + 1}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="block space-y-1 text-sm">
              <span>Time (SAST)</span>
              <input type="time" className={FIELD} value={hhmm(s.digest_time)} onChange={(e) => patch({ digest_time: e.target.value || "07:00" })} />
            </label>
          </div>
        ) : null}
        {mode === "user" ? (
          <div className="space-y-1">
            <p className="text-sm">Quiet hours (optional)</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">From</span>
                <input type="time" className={FIELD} value={hhmm(s.quiet_start)} onChange={(e) => patch({ quiet_start: e.target.value || null })} />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Until</span>
                <input type="time" className={FIELD} value={hhmm(s.quiet_end)} onChange={(e) => patch({ quiet_end: e.target.value || null })} />
              </label>
            </div>
            {!quietHoursValid(s.quiet_start, s.quiet_end) ? (
              <p role="alert" className="text-xs text-destructive">
                Set both times, or clear both.
              </p>
            ) : null}
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">Email digests are logged only for now; nothing is sent.</p>
        <p className="text-xs text-muted-foreground">Phone alerts follow this frequency and your quiet hours (SAST).</p>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" disabled={saveSettings.isPending || !draft} onClick={() => saveSettings.mutate()}>
          {saveSettings.isPending ? "Saving…" : "Save email settings"}
        </Button>
        {mode === "user" ? (
          <Button type="button" variant="outline" className="min-h-11" disabled={reset.isPending} onClick={() => reset.mutate()}>
            Reset to organisation defaults
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Titled section; renders nothing when the viewer can receive no alert types (or org mode and not an admin). */
export function NotificationSection({ mode }: { mode: "user" | "org" }) {
  const { activeRole, isPlatformOwner } = useOrg();
  if (typesForRole(activeRole, isPlatformOwner).length === 0) return null;
  if (mode === "org" && activeRole !== "organisation_admin" && !isPlatformOwner) return null;
  return (
    <section aria-labelledby={`np-${mode}-h`} className="space-y-3 border-t pt-4">
      <div>
        <h2 id={`np-${mode}-h`} className="font-sans text-base font-semibold">
          {mode === "user" ? "Notifications" : "Notification defaults"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {mode === "user"
            ? "Choose what shows in your bell and what is included in email digests. Defaults come from your organisation."
            : "Defaults for everyone in the organisation. People can override these on their profile."}
        </p>
      </div>
      {mode === "user" ? <PhoneNotificationsCard /> : null}
      <NotificationPreferences mode={mode} />
    </section>
  );
}
