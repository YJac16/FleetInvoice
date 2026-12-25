"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_TYPES,
  ENTITY_LABELS,
  FIELD_TYPE_LABELS,
  cleanName,
  isDuplicateName,
  validateFieldDef,
  type CustomFieldEntity,
} from "@/features/settings/lib/custom-fields";
import { DRIVER_DOC_LABELS, DRIVER_DOC_TYPES, isDocRequired } from "@/features/settings/lib/required-docs";
import { patchOrgCompany } from "@/services/org-company.service";
import {
  addCustomFieldDef,
  addVehicleCategory,
  getCustomFieldsState,
  getRequiredDocsState,
  saveRequiredDoc,
  updateCustomFieldDef,
  updateVehicleCategory,
} from "@/services/org-extras.service";
import { getErrorMessage } from "@/utils/errors";

/** Flag row shared by both cards: platform owner switches it, everyone else sees why it is off. */
export function FlagRow({ id, title, flagOn, offText, loading, pending, onChange }: { id: string; title: string; flagOn: boolean; offText: string; loading: boolean; pending: boolean; onChange: (on: boolean) => void }) {
  const { isPlatformOwner } = useOrg();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-3" data-testid={`${id}-flag`}>
      <div className="min-w-0">
        <p id={`${id}-flag-label`} className="text-sm font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">
          {flagOn ? "On." : offText} {isPlatformOwner ? "" : "Only the platform owner can change this."}
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Switch checked={flagOn} disabled={!isPlatformOwner || pending || loading} aria-labelledby={`${id}-flag-label`} onCheckedChange={onChange} />
        {isPlatformOwner ? null : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
            <Lock className="size-3" aria-hidden />
            Platform owner only
          </span>
        )}
      </div>
    </div>
  );
}

/** Settings > Organisation > Required driver documents (N4). Off by default; Compliance only uses it when on. */
export function RequiredDocsCard({ organisationId }: { organisationId: string }) {
  const qc = useQueryClient();
  const { isPlatformOwner, activeRole } = useOrg();
  const key = ["required-docs-state", organisationId];
  const q = useQuery({ queryKey: key, queryFn: () => getRequiredDocsState(organisationId), retry: false });
  const flagOn = q.data?.flagOn === true;
  const rows = q.data?.rows ?? [];
  const canEdit = flagOn && (activeRole === "organisation_admin" || isPlatformOwner);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: key });
    await qc.invalidateQueries({ queryKey: ["compliance-missing-required-docs"] });
  };
  const cell = useMutation({
    mutationFn: (v: { docType: (typeof DRIVER_DOC_TYPES)[number]; required: boolean }) => saveRequiredDoc(organisationId, v.docType, v.required),
    onSuccess: async () => {
      await refresh();
      toast.success("Required documents saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const flag = useMutation({
    mutationFn: (on: boolean) => patchOrgCompany(organisationId, { feature_required_driver_docs: on }),
    onSuccess: async () => {
      await refresh();
      toast.success("Required documents setting saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const count = DRIVER_DOC_TYPES.filter((t) => isDocRequired(rows, t)).length;

  return (
    <CollapsibleCard
      id="required-docs"
      wide
      title="Required driver documents"
      summary={q.isLoading ? "Loading…" : flagOn ? `On: ${count} required.` : "Off: Compliance only checks the dates it checks today."}
    >
      <FlagRow
        id="required-docs"
        title="Required documents checklist"
        flagOn={flagOn}
        loading={q.isLoading}
        pending={flag.isPending}
        offText="Off. The checklist below is a preview and changes nothing."
        onChange={(on) => flag.mutate(on)}
      />
      <p className="text-sm text-muted-foreground">
        When on, Compliance lists any active driver who has no accepted, current copy of a required document. Uploads still waiting for review do not count.
      </p>
      <ul className="divide-y rounded-xl border" data-testid="required-docs-list">
        {DRIVER_DOC_TYPES.map((t) => (
          <li key={t} className="flex min-h-14 items-center justify-between gap-3 px-3 py-2">
            <span id={`req-${t}`} className="min-w-0 text-sm font-medium">{DRIVER_DOC_LABELS[t]}</span>
            <Switch
              checked={isDocRequired(rows, t)}
              disabled={!canEdit || cell.isPending}
              aria-labelledby={`req-${t}`}
              onCheckedChange={(required) => cell.mutate({ docType: t, required })}
            />
          </li>
        ))}
      </ul>
      {!flagOn && !q.isLoading ? <p className="text-xs text-muted-foreground" data-testid="required-docs-disabled-note">Switched off, so these are locked. Turn the setting on first.</p> : null}
    </CollapsibleCard>
  );
}

/** Settings > Organisation > Vehicle categories and custom fields (N5). Off by default; Drivers, Vehicles and Trips are untouched while off. */
export function CustomFieldsCard({ organisationId }: { organisationId: string }) {
  const qc = useQueryClient();
  const { isPlatformOwner, activeRole } = useOrg();
  const key = ["custom-fields-state", organisationId];
  const q = useQuery({ queryKey: key, queryFn: () => getCustomFieldsState(organisationId), retry: false });
  const flagOn = q.data?.flagOn === true;
  const categories = q.data?.categories ?? [];
  const defs = q.data?.defs ?? [];
  const canEdit = flagOn && (activeRole === "organisation_admin" || isPlatformOwner);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: key });
    await qc.invalidateQueries({ queryKey: ["custom-fields-runtime"] });
  };
  const onError = (e: unknown) => toast.error(getErrorMessage(e));

  const flag = useMutation({
    mutationFn: (on: boolean) => patchOrgCompany(organisationId, { feature_custom_fields: on }),
    onSuccess: async () => {
      await refresh();
      toast.success("Custom fields setting saved");
    },
    onError,
  });

  const [catName, setCatName] = useState("");
  const addCat = useMutation({
    mutationFn: async () => {
      const n = cleanName(catName, "Category name");
      if (!n.ok) throw new Error(n.message);
      if (isDuplicateName(categories.map((c) => c.name), n.value)) throw new Error("That category already exists.");
      await addVehicleCategory(organisationId, n.value);
    },
    onSuccess: async () => {
      setCatName("");
      await refresh();
      toast.success("Category added");
    },
    onError,
  });
  const toggleCat = useMutation({
    mutationFn: (v: { id: string; active: boolean }) => updateVehicleCategory(organisationId, v.id, { active: v.active }),
    onSuccess: refresh,
    onError,
  });

  const [entity, setEntity] = useState<CustomFieldEntity>("vehicle");
  const [label, setLabel] = useState("");
  const [type, setType] = useState<string>("text");
  const [optionsText, setOptionsText] = useState("");
  const [required, setRequired] = useState(false);
  const addDef = useMutation({
    mutationFn: async () => {
      const v = validateFieldDef({ label, field_type: type, optionsText });
      if (!v.ok) throw new Error(v.message);
      const same = defs.filter((d) => d.entity === entity);
      if (isDuplicateName(same.map((d) => d.label), v.label)) throw new Error("That field already exists for this area.");
      await addCustomFieldDef(organisationId, {
        entity,
        label: v.label,
        field_type: type,
        options: v.options,
        required,
        sort_order: same.reduce((m, d) => Math.max(m, d.sort_order), 0) + 10,
      });
    },
    onSuccess: async () => {
      setLabel("");
      setOptionsText("");
      setRequired(false);
      await refresh();
      toast.success("Field added");
    },
    onError,
  });
  const patchDef = useMutation({
    mutationFn: (v: { id: string; patch: { required?: boolean; active?: boolean } }) => updateCustomFieldDef(organisationId, v.id, v.patch),
    onSuccess: refresh,
    onError,
  });

  return (
    <CollapsibleCard
      id="custom-fields"
      wide
      title="Vehicle categories and custom fields"
      summary={q.isLoading ? "Loading…" : flagOn ? `On: ${categories.filter((c) => c.active).length} categories, ${defs.filter((d) => d.active).length} fields.` : "Off: Drivers, Vehicles and Trips are unchanged."}
    >
      <FlagRow
        id="custom-fields"
        title="Categories and custom fields"
        flagOn={flagOn}
        loading={q.isLoading}
        pending={flag.isPending}
        offText="Off. Nothing below shows on Drivers, Vehicles or Trips."
        onChange={(on) => flag.mutate(on)}
      />
      {!flagOn && !q.isLoading ? <p className="text-xs text-muted-foreground" data-testid="custom-fields-disabled-note">Switched off, so everything below is locked. Turn the setting on first.</p> : null}
      {flagOn && !canEdit ? <p className="text-xs text-muted-foreground">Only an organisation admin can change categories and fields.</p> : null}

      <section aria-labelledby="vc-h" className="space-y-3">
        <h3 id="vc-h" className="font-sans text-sm font-semibold">Vehicle categories</h3>
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            addCat.mutate();
          }}
        >
          <label className="min-w-0 flex-1 space-y-1 text-xs text-muted-foreground">
            New category
            <Input className="min-h-11" value={catName} maxLength={60} disabled={!canEdit} onChange={(e) => setCatName(e.target.value)} placeholder="e.g. Minibus" />
          </label>
          <Button type="submit" className="min-h-11 sm:self-end" disabled={!canEdit || addCat.isPending}>Add category</Button>
        </form>
        {categories.length === 0 ? (
          <p className="text-sm text-muted-foreground">No categories yet.</p>
        ) : (
          <ul className="divide-y rounded-xl border" data-testid="category-list">
            {categories.map((c) => (
              <li key={c.id} className="flex min-h-12 items-center justify-between gap-3 px-3 py-2">
                <span className={`min-w-0 break-words text-sm ${c.active ? "" : "text-muted-foreground line-through"}`} id={`cat-${c.id}`}>{c.name}</span>
                <Switch checked={c.active} disabled={!canEdit || toggleCat.isPending} aria-labelledby={`cat-${c.id}`} onCheckedChange={(active) => toggleCat.mutate({ id: c.id, active })} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="cf-h" className="space-y-3">
        <h3 id="cf-h" className="font-sans text-sm font-semibold">Custom fields</h3>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            addDef.mutate();
          }}
        >
          <label className="space-y-1 text-xs text-muted-foreground">
            Shows on
            <select className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground" value={entity} disabled={!canEdit} onChange={(e) => setEntity(e.target.value as CustomFieldEntity)}>
              {CUSTOM_FIELD_ENTITIES.map((en) => <option key={en} value={en}>{ENTITY_LABELS[en]}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            Type
            <select className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground" value={type} disabled={!canEdit} onChange={(e) => setType(e.target.value)}>
              {CUSTOM_FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
            Label
            <Input className="min-h-11" value={label} maxLength={60} disabled={!canEdit} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Fleet number" />
          </label>
          {type === "select" ? (
            <label className="space-y-1 text-xs text-muted-foreground sm:col-span-2">
              Choices (comma or new line)
              <Input className="min-h-11" value={optionsText} disabled={!canEdit} onChange={(e) => setOptionsText(e.target.value)} placeholder="Red, Blue, Green" />
            </label>
          ) : null}
          <div className="flex min-h-11 items-center justify-between gap-3 sm:col-span-2">
            <span id="cf-required" className="text-sm">Required</span>
            <Switch checked={required} disabled={!canEdit} aria-labelledby="cf-required" onCheckedChange={setRequired} />
          </div>
          <Button type="submit" className="min-h-11 sm:col-span-2" disabled={!canEdit || addDef.isPending}>Add field</Button>
        </form>
        {defs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No custom fields yet.</p>
        ) : (
          <ul className="divide-y rounded-xl border" data-testid="field-list">
            {defs.map((d) => (
              <li key={d.id} className="space-y-2 px-3 py-3">
                <div className="min-w-0">
                  <p className={`break-words text-sm font-medium ${d.active ? "" : "text-muted-foreground line-through"}`}>{d.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {ENTITY_LABELS[d.entity as CustomFieldEntity] ?? d.entity} · {FIELD_TYPE_LABELS[d.field_type as keyof typeof FIELD_TYPE_LABELS] ?? d.field_type}
                    {d.options?.length ? ` · ${d.options.join(", ")}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                  <span className="flex min-h-11 items-center gap-2 text-sm">
                    <span id={`req-${d.id}`}>Required</span>
                    <Switch checked={d.required} disabled={!canEdit || patchDef.isPending} aria-labelledby={`req-${d.id}`} onCheckedChange={(v) => patchDef.mutate({ id: d.id, patch: { required: v } })} />
                  </span>
                  <span className="flex min-h-11 items-center gap-2 text-sm">
                    <span id={`act-${d.id}`}>Active</span>
                    <Switch checked={d.active} disabled={!canEdit || patchDef.isPending} aria-labelledby={`act-${d.id}`} onCheckedChange={(v) => patchDef.mutate({ id: d.id, patch: { active: v } })} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </CollapsibleCard>
  );
}
