"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Camera, ExternalLink, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { IncidentDeadlineBanner } from "@/features/incidents/components/incident-deadline-banner";
import { Field, RepeatCard, TextInput, YesNo } from "@/features/incidents/components/incident-form-parts";
import { NearestSapsPanel } from "@/features/incidents/components/nearest-saps-panel";
import { PhotoThumb } from "@/features/incidents/components/photo-thumb";
import {
  applyStation,
  buildPoliceFields,
  CHANNEL_LABELS,
  DAMAGE_AREA_LABELS,
  deadlineView,
  formFromIncident,
  PERSON_ROLE_LABELS,
  PHOTO_TAG_LABELS,
  type IncidentFormState,
} from "@/features/incidents/lib/form";
import { compressImage, MAX_UPLOAD_BYTES } from "@/features/incidents/lib/image-compress";
import { googleMapsPointUrl, type OfficeCapabilities } from "@/features/incidents/lib/office";
import type { IncidentAccess } from "@/lib/incidents/access";
import { formatSastDateTime } from "@/lib/incidents/deadline";
import {
  DAMAGE_AREAS,
  INJURY_NOTE_MAX,
  PHOTO_TAGS,
  type Incident,
  type IncidentEvent,
  type IncidentInjury,
  type IncidentParty,
  type IncidentPhoto,
  type PartyKind,
  type PersonRole,
  type PhotoTag,
} from "@/lib/incidents/types";
import { cn } from "@/lib/utils";
import {
  addIncidentEvent,
  addIncidentParty,
  deleteIncidentInjury,
  deleteIncidentParty,
  insertIncidentInjury,
  updateIncident,
  updateIncidentInjury,
  uploadIncidentPhoto,
} from "@/services/incidents.service";
import { getErrorMessage } from "@/utils/errors";

const SELECT = "min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type Ctx = { organisationId: string; incident: Incident; caps: OfficeCapabilities };

function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ["incident-office-detail"] }), qc.invalidateQueries({ queryKey: ["incidents-office"] })]);
}

/* ------------------------------ overview ------------------------------ */

const LEVEL_STYLE = {
  ok: "border-emerald-600/50 bg-emerald-600/15",
  damaged: "border-amber-500/60 bg-amber-500/20",
  severe: "border-destructive/60 bg-destructive/15",
} as const;
const LEVEL_LABEL = { ok: "OK", damaged: "Damaged", severe: "Severe" } as const;

export function OverviewPanel({ incident }: { incident: Incident }) {
  const hasGps = incident.latitude !== null && incident.longitude !== null;
  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-muted-foreground">What happened</dt>
        <dd className="whitespace-pre-wrap">{incident.description}</dd>
        <dt className="text-muted-foreground">Location</dt>
        <dd className="space-y-1">
          <p>{incident.location_address || "No address given"}</p>
          {hasGps ? (
            <p className="tabular-nums">
              {incident.latitude!.toFixed(5)}, {incident.longitude!.toFixed(5)}
              {incident.location_accuracy_m ? ` (±${incident.location_accuracy_m} m)` : ""}{" "}
              <a className="inline-flex min-h-11 items-center gap-1 underline underline-offset-4" href={googleMapsPointUrl(incident.latitude!, incident.longitude!)} target="_blank" rel="noopener noreferrer">
                Open in Google Maps <ExternalLink className="size-3.5" aria-hidden />
              </a>
            </p>
          ) : null}
        </dd>
        <dt className="text-muted-foreground">Weather and road</dt>
        <dd>{[incident.weather_conditions, incident.road_surface].filter(Boolean).join(" · ") || "Not given"}</dd>
        <dt className="text-muted-foreground">Passengers</dt>
        <dd>{incident.passenger_count}</dd>
        {incident.tow_company || incident.tow_truck_reg || incident.tow_driver_name ? (
          <>
            <dt className="text-muted-foreground">Tow</dt>
            <dd>{[incident.tow_company, incident.tow_truck_reg, incident.tow_driver_name].filter(Boolean).join(" · ")}</dd>
          </>
        ) : null}
      </dl>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Damage checklist</h3>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9" data-testid="damage-grid">
          {DAMAGE_AREAS.map((a) => {
            const level = incident.damage_checklist[a] ?? "ok";
            return (
              <li key={a} className={cn("rounded-lg border p-2 text-center text-xs", LEVEL_STYLE[level])}>
                <p className="font-medium">{DAMAGE_AREA_LABELS[a]}</p>
                <p className="text-muted-foreground">{LEVEL_LABEL[level]}</p>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/* ------------------------------- police ------------------------------- */

export function PolicePanel({ ctx }: { ctx: Ctx }) {
  const { incident, organisationId, caps } = ctx;
  const refresh = useRefresh();
  const [form, setForm] = useState<IncidentFormState>(() => formFromIncident(incident));
  const set = <K extends keyof IncidentFormState>(k: K, v: IncidentFormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const view = deadlineView({ occurredAt: incident.occurred_at, anyInjuryOrFatality: incident.any_injury || incident.any_fatality, reportedAtScene: incident.police_reported_at_scene, policeReported: incident.police_reported });
  const save = useMutation({
    mutationFn: async () => {
      const police = buildPoliceFields(form);
      // Basic statuses only: dispatchers never set follow-up statuses.
      const status = police.police_reported && incident.status === "reported" ? "police_reported" : incident.status;
      await updateIncident(organisationId, incident.id, { ...police, status });
      await addIncidentEvent(organisationId, incident.id, "police_updated", { note: "Police details updated" });
    },
    onSuccess: async () => {
      await refresh();
      toast.success("Police details saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  return (
    <div className="space-y-4">
      <IncidentDeadlineBanner view={view} policeReported={incident.police_reported} />
      {!caps.edit ? (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]" data-testid="police-readonly">
          <dt className="text-muted-foreground">Reported</dt>
          <dd>{incident.police_reported ? "Yes" : "No"}</dd>
          <dt className="text-muted-foreground">Channel</dt>
          <dd>{incident.police_report_channel ? CHANNEL_LABELS[incident.police_report_channel] : "Not given"}</dd>
          <dt className="text-muted-foreground">Station</dt>
          <dd>{incident.police_station_name || "Not given"}</dd>
          <dt className="text-muted-foreground">Reference</dt>
          <dd>{incident.police_ref_number ? `${incident.police_ref_type ?? ""} ${incident.police_ref_number}`.trim() : "Not given"}</dd>
          <dt className="text-muted-foreground">Officer</dt>
          <dd>{incident.police_officer_name || "Not given"}</dd>
          <dt className="text-muted-foreground">Reported at</dt>
          <dd className="tabular-nums">{incident.police_reported_at ? `${formatSastDateTime(incident.police_reported_at)} SAST` : "Not given"}</dd>
        </dl>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {incident.latitude !== null && incident.longitude !== null ? (
            <NearestSapsPanel lat={incident.latitude} lon={incident.longitude} selectedName={form.police_station_name} onSelect={(s) => setForm((f) => applyStation(f, s))} />
          ) : null}
          <YesNo legend="Reported to the police?" value={form.police_reported} onChange={(v) => set("police_reported", v)} />
          <TextInput id="po-station" label="Police station" value={form.police_station_name} onChange={(v) => set("police_station_name", v)} />
          {form.police_reported ? (
            <>
              <Field label="How was it reported?" htmlFor="po-channel">
                <select id="po-channel" className={SELECT} value={form.police_report_channel} onChange={(e) => set("police_report_channel", e.target.value as IncidentFormState["police_report_channel"])}>
                  <option value="">Choose</option>
                  {(Object.keys(CHANNEL_LABELS) as Array<keyof typeof CHANNEL_LABELS>).map((c) => (
                    <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-[7rem_1fr] gap-3">
                <Field label="Reference type" htmlFor="po-ref-type">
                  <select id="po-ref-type" className={SELECT} value={form.police_ref_type} onChange={(e) => set("police_ref_type", e.target.value as IncidentFormState["police_ref_type"])}>
                    <option value="">-</option>
                    <option value="AR">AR</option>
                    <option value="CAS">CAS</option>
                    <option value="CRN">CRN</option>
                  </select>
                </Field>
                <TextInput id="po-ref-no" label="Reference number" value={form.police_ref_number} onChange={(v) => set("police_ref_number", v)} />
              </div>
              <TextInput id="po-officer" label="Officer name" value={form.police_officer_name} onChange={(v) => set("police_officer_name", v)} />
              <div className="grid grid-cols-2 gap-3">
                <TextInput id="po-date" label="Date reported (YYYY-MM-DD)" value={form.police_reported_date} onChange={(v) => set("police_reported_date", v)} />
                <TextInput id="po-time" label="Time (SAST)" type="time" value={form.police_reported_time} onChange={(v) => set("police_reported_time", v)} />
              </div>
              <YesNo legend="Did police attend the scene?" value={form.police_attended_scene} onChange={(v) => set("police_attended_scene", v)} />
            </>
          ) : null}
          <Button type="submit" className="min-h-11" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save police details"}
          </Button>
        </form>
      )}
    </div>
  );
}

/* ------------------------------- people ------------------------------- */

const GROUPS: { kinds: PartyKind[]; title: string }[] = [
  { kinds: ["other_driver", "other_owner"], title: "Other drivers and owners" },
  { kinds: ["passenger"], title: "Passengers" },
  { kinds: ["witness", "pedestrian"], title: "Witnesses" },
];

export function PartiesPanel({ ctx, parties }: { ctx: Ctx; parties: IncidentParty[] }) {
  const refresh = useRefresh();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [kind, setKind] = useState<PartyKind>("other_driver");
  const add = useMutation({
    mutationFn: () => addIncidentParty(ctx.organisationId, ctx.incident.id, { party_kind: kind, full_name: name.trim(), phone: phone.trim() || null, is_passenger: kind === "passenger" }),
    onSuccess: async () => {
      setName("");
      setPhone("");
      await refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => deleteIncidentParty(ctx.organisationId, id),
    onSuccess: () => refresh(),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  return (
    <div className="space-y-6">
      {GROUPS.map((g) => {
        const list = parties.filter((p) => g.kinds.includes(p.party_kind));
        return (
          <section key={g.title} className="space-y-2">
            <h3 className="text-sm font-semibold">{g.title}</h3>
            {list.length === 0 ? <p className="text-sm text-muted-foreground">None recorded.</p> : null}
            <ul className="grid gap-3 md:grid-cols-2">
              {list.map((p) => (
                <li key={p.id}>
                  <RepeatCard title={p.full_name} onRemove={ctx.caps.edit ? () => del.mutate(p.id) : undefined}>
                    <p className="text-sm text-muted-foreground">
                      {[p.phone, p.email, p.vehicle_reg, [p.vehicle_make, p.vehicle_model, p.vehicle_colour].filter(Boolean).join(" "), p.insurer_name ? `${p.insurer_name} ${p.policy_number ?? ""}`.trim() : null].filter(Boolean).join(" · ") || "No contact details"}
                    </p>
                  </RepeatCard>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {ctx.caps.edit ? (
        <form
          className="space-y-3 rounded-xl border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) add.mutate();
          }}
        >
          <h3 className="text-sm font-semibold">Add a person</h3>
          <Field label="Type" htmlFor="pp-kind">
            <select id="pp-kind" className={SELECT} value={kind} onChange={(e) => setKind(e.target.value as PartyKind)}>
              <option value="other_driver">Other driver</option>
              <option value="other_owner">Other owner</option>
              <option value="passenger">Passenger</option>
              <option value="witness">Witness</option>
            </select>
          </Field>
          <TextInput id="pp-name" label="Name" value={name} onChange={setName} />
          <TextInput id="pp-phone" label="Phone" value={phone} onChange={setPhone} type="tel" inputMode="tel" />
          <Button type="submit" className="min-h-11" disabled={add.isPending || !name.trim()}>
            Add person
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/* ------------------------------- photos ------------------------------- */

export function PhotosPanel({ ctx, photos }: { ctx: Ctx; photos: IncidentPhoto[] }) {
  const refresh = useRefresh();
  const [tag, setTag] = useState<PhotoTag>("scene_wide");
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const f = await compressImage(file);
      if (f.size > MAX_UPLOAD_BYTES) throw new Error("File must be 10 MB or smaller");
      return uploadIncidentPhoto(ctx.organisationId, ctx.incident.id, f, tag);
    },
    onSuccess: () => refresh(),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const grouped = PHOTO_TAGS.map((t) => ({ tag: t, items: photos.filter((p) => p.tag === t) })).filter((g) => g.items.length);
  return (
    <div className="space-y-6">
      {grouped.length === 0 ? <p className="text-sm text-muted-foreground">No photos yet.</p> : null}
      {grouped.map((g) => (
        <section key={g.tag} className="space-y-2">
          <h3 className="text-sm font-semibold">{PHOTO_TAG_LABELS[g.tag]}</h3>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {g.items.map((p) => (
              <li key={p.id}>
                <PhotoThumb photo={p} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {ctx.caps.edit ? (
        <div className="space-y-3 rounded-xl border p-4">
          <Field label="Photo type" htmlFor="ph-tag">
            <select id="ph-tag" className={SELECT} value={tag} onChange={(e) => setTag(e.target.value as PhotoTag)}>
              {PHOTO_TAGS.map((t) => (
                <option key={t} value={t}>{PHOTO_TAG_LABELS[t]}</option>
              ))}
            </select>
          </Field>
          <label htmlFor="ph-file" className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border bg-background text-sm font-medium hover:bg-muted">
            <Camera className="size-4" aria-hidden />
            {upload.isPending ? "Uploading…" : "Upload photo"}
          </label>
          <input
            id="ph-file"
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) upload.mutate(f);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------- injuries (POPIA s26) ------------------------ */

/**
 * Rendered AND fetched only for organisation_admin / platform_owner. The parent passes
 * `injuries` only when access.injuries; this component also refuses to mount without it.
 */
export function InjuriesPanel({ ctx, access, injuries }: { ctx: Ctx; access: IncidentAccess; injuries: IncidentInjury[] }) {
  const refresh = useRefresh();
  const [label, setLabel] = useState("");
  const [role, setRole] = useState<PersonRole>("other_driver");
  const [hospital, setHospital] = useState("");
  const [note, setNote] = useState("");
  if (!ctx.caps.injuries) return null;
  const add = async () => {
    try {
      await insertIncidentInjury(ctx.organisationId, ctx.incident.id, { person_role: role, person_label: label.trim(), injured: true, taken_to_hospital: Boolean(hospital.trim()), hospital_name: hospital.trim() || null, short_note: note.trim() || null });
      setLabel("");
      setHospital("");
      setNote("");
      await refresh();
    } catch (e) {
      toast.error(getErrorMessage(e));
    }
  };
  return (
    <div className="space-y-4" data-testid="injuries-panel">
      <p className="inline-flex items-center gap-2 rounded-full bg-amber-500/20 px-3 py-1 text-xs font-medium" data-testid="popia-badge">
        <ShieldAlert className="size-3.5" aria-hidden />
        POPIA s26: Admin and Owner only
      </p>
      {injuries.length === 0 ? <p className="text-sm text-muted-foreground">No injury records.</p> : null}
      <ul className="grid gap-3 md:grid-cols-2">
        {injuries.map((r) => (
          <li key={r.id}>
            <RepeatCard
              title={`${r.person_label} (${PERSON_ROLE_LABELS[r.person_role]})`}
              onRemove={() => void deleteIncidentInjury(ctx.organisationId, r.id, access).then(refresh).catch((e) => toast.error(getErrorMessage(e)))}
            >
              <p className="text-sm">{r.taken_to_hospital ? `Taken to hospital${r.hospital_name ? `: ${r.hospital_name}` : ""}` : "Not taken to hospital"}</p>
              {r.short_note ? <p className="text-sm text-muted-foreground">{r.short_note}</p> : null}
              <Button type="button" variant="outline" className="min-h-11" onClick={() => void updateIncidentInjury(ctx.organisationId, r.id, { fatal: !r.fatal }, access).then(refresh).catch((e) => toast.error(getErrorMessage(e)))}>
                {r.fatal ? "Mark not fatal" : "Mark fatal"}
              </Button>
              {r.fatal ? <p className="text-sm font-medium">Fatal</p> : null}
            </RepeatCard>
          </li>
        ))}
      </ul>
      <form
        className="space-y-3 rounded-xl border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim()) void add();
        }}
      >
        <h3 className="text-sm font-semibold">Add injury record</h3>
        <Field label="Who" htmlFor="inj-role">
          <select id="inj-role" className={SELECT} value={role} onChange={(e) => setRole(e.target.value as PersonRole)}>
            {(Object.keys(PERSON_ROLE_LABELS) as PersonRole[]).map((r) => (
              <option key={r} value={r}>{PERSON_ROLE_LABELS[r]}</option>
            ))}
          </select>
        </Field>
        <TextInput id="inj-label" label="Name or description" value={label} onChange={setLabel} />
        <TextInput id="inj-hosp" label="Hospital (leave empty if not taken)" value={hospital} onChange={setHospital} />
        <Field label="Short note" htmlFor="inj-note" hint={`${note.length}/${INJURY_NOTE_MAX}`}>
          <Textarea id="inj-note" rows={2} maxLength={INJURY_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Button type="submit" className="min-h-11" disabled={!label.trim()}>
          Add injury record
        </Button>
      </form>
    </div>
  );
}

/** What every other role sees: the flag only, never the details. */
export function InjuryFlagNote({ incident }: { incident: Incident }) {
  if (!incident.any_injury && !incident.any_fatality) return null;
  return (
    <p className="rounded-lg border bg-muted/40 p-3 text-sm" data-testid="injury-flag">
      Injury flagged (yes, details restricted to admin)
    </p>
  );
}

/* ------------------------------ timeline ------------------------------ */

const EVENT_LABEL: Record<string, string> = {
  created: "Report created",
  submitted: "Report submitted",
  police_updated: "Police details updated",
  status_changed: "Status changed",
  off_road_updated: "Off-road dates updated",
  claim_updated: "Claim updated",
  locked: "Locked for the driver",
  unlocked: "Unlocked for the driver",
  note_added: "Note",
};

export function TimelinePanel({ ctx, events }: { ctx: Ctx; events: IncidentEvent[] }) {
  const refresh = useRefresh();
  const [note, setNote] = useState("");
  const add = useMutation({
    mutationFn: () => addIncidentEvent(ctx.organisationId, ctx.incident.id, "note_added", { note: note.trim() }),
    onSuccess: async () => {
      setNote("");
      await refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const sorted = [...events].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return (
    <div className="space-y-4">
      <ol className="space-y-3 border-l pl-4">
        {sorted.map((e) => (
          <li key={e.id} className="text-sm">
            <p className="font-medium">{EVENT_LABEL[e.event_type] ?? e.event_type}</p>
            <p className="text-xs text-muted-foreground tabular-nums">{formatSastDateTime(e.created_at)} SAST</p>
            {e.note ? <p className="mt-1 whitespace-pre-wrap">{e.note}</p> : null}
          </li>
        ))}
      </ol>
      {ctx.caps.edit ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim()) add.mutate();
          }}
        >
          <Field label="Add note" htmlFor="tl-note">
            <Textarea id="tl-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Button type="submit" className="min-h-11" disabled={!note.trim() || add.isPending}>
            Add note
          </Button>
        </form>
      ) : null}
    </div>
  );
}
