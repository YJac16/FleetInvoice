"use client";

import { useState } from "react";
import { toast } from "sonner";

import { setFeatureFlagAction } from "@/app/(dashboard)/platform/actions";
import { ReasonDialog } from "@/features/platform/components/reason-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { PlatformFlag, PlatformOrg } from "@/lib/platform/server";

type Change = {
  flag: PlatformFlag;
  organisationId: string | null;
  organisationName: string | null;
  /** null clears an organisation override. */
  enabled: boolean | null;
};

/**
 * The single editor for app-wide and per-organisation feature flags. Every change asks for
 * a reason and is written to platform_audit_logs by platform_set_feature_flag.
 */
export function FlagsPanel({ flags, orgs }: { flags: PlatformFlag[]; orgs: PlatformOrg[] }) {
  const [change, setChange] = useState<Change | null>(null);
  const [overrideOrg, setOverrideOrg] = useState<Record<string, string>>({});

  const summary = change
    ? change.enabled === null
      ? `Clear the override for ${change.organisationName}. It will follow the app-wide setting again.`
      : change.organisationId
        ? `Turn "${change.flag.label}" ${change.enabled ? "on" : "off"} for ${change.organisationName} only.`
        : `Turn "${change.flag.label}" ${change.enabled ? "on" : "off"} for every organisation without its own override.`
    : "";

  return (
    <div className="space-y-4">
      {flags.length === 0 ? <p className="text-sm text-muted-foreground">No feature flags are registered.</p> : null}
      {flags.map((flag) => {
        const overriddenIds = new Set(flag.overrides.map((o) => o.organisation_id));
        const candidates = orgs.filter((o) => !overriddenIds.has(o.id));
        return (
          <Card key={flag.key} className="rounded-2xl shadow-none">
            <CardHeader className="gap-1">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle className="text-base">{flag.label}</CardTitle>
                  <p className="font-mono text-[11px] text-muted-foreground">{flag.key}</p>
                </div>
                <label className="flex shrink-0 items-center gap-2 text-sm">
                  <span className="text-muted-foreground">{flag.default_enabled ? "On" : "Off"} app-wide</span>
                  <Switch
                    checked={flag.default_enabled}
                    aria-label={`${flag.label} app-wide`}
                    onCheckedChange={(v) =>
                      setChange({ flag, organisationId: null, organisationName: null, enabled: Boolean(v) })
                    }
                  />
                </label>
              </div>
              {flag.description ? <p className="text-sm text-muted-foreground">{flag.description}</p> : null}
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <h3 className="text-xs font-medium text-muted-foreground uppercase">Organisation overrides</h3>
                {flag.overrides.length === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">None. Every organisation follows the app-wide setting.</p>
                ) : (
                  <ul className="mt-1 divide-y rounded-xl border">
                    {flag.overrides.map((o) => (
                      <li key={o.organisation_id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                        <span className="min-w-0 flex-1 truncate font-medium">{o.organisation_name}</span>
                        <span className="text-muted-foreground">{o.enabled ? "On" : "Off"}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setChange({ flag, organisationId: o.organisation_id, organisationName: o.organisation_name, enabled: !o.enabled })
                          }
                        >
                          Turn {o.enabled ? "off" : "on"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setChange({ flag, organisationId: o.organisation_id, organisationName: o.organisation_name, enabled: null })
                          }
                        >
                          Clear
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {candidates.length > 0 ? (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <select
                    aria-label={`Add an override for ${flag.label}`}
                    value={overrideOrg[flag.key] ?? ""}
                    onChange={(e) => setOverrideOrg((s) => ({ ...s, [flag.key]: e.target.value }))}
                    className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm"
                  >
                    <option value="">Add an organisation override…</option>
                    {candidates.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    {([true, false] as const).map((on) => (
                      <Button
                        key={String(on)}
                        variant="outline"
                        className="h-10 flex-1"
                        disabled={!overrideOrg[flag.key]}
                        onClick={() => {
                          const org = orgs.find((o) => o.id === overrideOrg[flag.key]);
                          if (org) setChange({ flag, organisationId: org.id, organisationName: org.name, enabled: on });
                        }}
                      >
                        Set {on ? "on" : "off"}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        );
      })}

      <ReasonDialog
        key={change ? `${change.flag.key}:${change.organisationId}:${String(change.enabled)}` : "none"}
        open={change !== null}
        onOpenChange={(o) => (!o ? setChange(null) : undefined)}
        title="Change feature flag"
        description={summary}
        confirmLabel="Confirm change"
        onConfirm={async (reason) => {
          if (!change) return "Nothing to change.";
          const res = await setFeatureFlagAction({
            key: change.flag.key,
            organisationId: change.organisationId,
            enabled: change.enabled,
            reason,
          });
          if (!res.ok) return res.error;
          toast.success("Feature flag updated");
          return null;
        }}
      />
    </div>
  );
}
