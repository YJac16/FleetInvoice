"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { defsForEntity, validateFieldValue, type CustomFieldEntity } from "@/features/settings/lib/custom-fields";
import { getCustomFieldsRuntime, saveCustomFieldValues, setVehicleCategory } from "@/services/org-extras.service";
import { getErrorMessage } from "@/utils/errors";

const selectCls = "min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground";

/**
 * Org custom fields (and, for vehicles, the category) on a Drivers / Vehicles / Trips form (N5).
 * Renders nothing at all while org_settings.feature_custom_fields is off, so those screens are
 * unchanged by default. Saves on its own button (admin only, RLS); other roles see the values read-only.
 */
export function CustomFieldsPanel({ organisationId, entity, entityId }: { organisationId: string; entity: CustomFieldEntity; entityId: string | undefined }) {
  const qc = useQueryClient();
  const { isPlatformOwner, activeRole } = useOrg();
  const canEdit = activeRole === "organisation_admin" || isPlatformOwner;
  const key = ["custom-fields-runtime", organisationId, entity, entityId ?? "new"];
  const q = useQuery({ queryKey: key, queryFn: () => getCustomFieldsRuntime(organisationId, entity, entityId), retry: false });
  const [values, setValues] = useState<Record<string, string>>({});
  const [categoryId, setCategoryId] = useState("");
  useEffect(() => {
    if (q.data?.flagOn) {
      setValues(q.data.values);
      setCategoryId(q.data.categoryId ?? "");
    }
  }, [q.data]);

  const save = useMutation({
    mutationFn: async () => {
      if (!entityId || !q.data) return;
      const defs = defsForEntity(q.data.defs, entity);
      for (const d of defs) {
        const err = validateFieldValue(d, values[d.id] ?? "");
        if (err) throw new Error(err);
      }
      const payload: Record<string, string> = {};
      for (const d of defs) payload[d.id] = values[d.id] ?? "";
      if (defs.length > 0) await saveCustomFieldValues(organisationId, entityId, payload);
      if (entity === "vehicle") await setVehicleCategory(organisationId, entityId, categoryId || null);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      toast.success("Saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (!q.data?.flagOn) return null;
  const defs = defsForEntity(q.data.defs, entity);
  const showCategory = entity === "vehicle";
  const categories = q.data.categories.filter((c) => c.active || c.id === q.data?.categoryId);
  if (defs.length === 0 && !(showCategory && categories.length > 0)) return null;

  const set = (id: string, v: string) => setValues((s) => ({ ...s, [id]: v }));
  const disabled = !canEdit || !entityId;

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-labelledby={`cf-${entity}`} data-testid="custom-fields-panel">
      <h2 id={`cf-${entity}`} className="font-sans text-base font-semibold">{showCategory ? "Category and custom fields" : "Custom fields"}</h2>
      {!entityId ? <p className="text-xs text-muted-foreground">Save first, then these can be filled in.</p> : null}
      {entityId && !canEdit ? <p className="text-xs text-muted-foreground">Only an organisation admin can change these.</p> : null}

      {showCategory ? (
        <label className="block space-y-1 text-sm">
          Category
          <select className={selectCls} value={categoryId} disabled={disabled} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">No category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? "" : " (inactive)"}</option>)}
          </select>
        </label>
      ) : null}

      {defs.map((d) => {
        const v = values[d.id] ?? "";
        const label = `${d.label}${d.required ? " *" : ""}`;
        if (d.field_type === "checkbox") {
          return (
            <label key={d.id} className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="size-5" checked={v === "true"} disabled={disabled} onChange={(e) => set(d.id, e.target.checked ? "true" : "false")} />
              {label}
            </label>
          );
        }
        return (
          <label key={d.id} className="block space-y-1 text-sm">
            {label}
            {d.field_type === "select" ? (
              <select className={selectCls} value={v} disabled={disabled} onChange={(e) => set(d.id, e.target.value)}>
                <option value="">Not set</option>
                {(d.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <Input
                className="min-h-11"
                type={d.field_type === "date" ? "date" : "text"}
                inputMode={d.field_type === "number" ? "decimal" : undefined}
                value={v}
                maxLength={500}
                disabled={disabled}
                onChange={(e) => set(d.id, e.target.value)}
              />
            )}
          </label>
        );
      })}

      {canEdit && entityId ? (
        <Button type="button" className="min-h-11 w-full" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      ) : null}
    </section>
  );
}
