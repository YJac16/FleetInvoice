"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { Camera, Crosshair, ShieldAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { IsoDateInput } from "@/components/shared/sast-date-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTimeParts, formatSastDateTime } from "@/lib/incidents/deadline";
import { IncidentDeadlineBanner } from "@/features/incidents/components/incident-deadline-banner";
import { Field, FormSection, RepeatCard, TextInput, YesNo } from "@/features/incidents/components/incident-form-parts";
import { NearestSapsPanel } from "@/features/incidents/components/nearest-saps-panel";
import { PhotoThumb } from "@/features/incidents/components/photo-thumb";
import {
  buildIncidentInput,
  buildPoliceFields,
  CHANNEL_LABELS,
  DAMAGE_AREA_LABELS,
  DAMAGE_LEVELS,
  deadlineView,
  emptyForm,
  emptyInjury,
  emptyOtherParty,
  emptyPerson,
  formFromIncident,
  injuryToInput,
  otherPartyToInput,
  passengerToInput,
  PERSON_ROLE_LABELS,
  PHOTO_TAG_LABELS,
  sastNowParts,
  sastToIso,
  pickIncidentTrip,
  resolveIncidentVehicle,
  applyStation,
  validateForSubmit,
  validateInjury,
  witnessToInput,
  type IncidentFormState,
  type InjuryDraft,
  type OtherPartyDraft,
  type PersonDraft,
} from "@/features/incidents/lib/form";
import { compressImage, MAX_UPLOAD_BYTES } from "@/features/incidents/lib/image-compress";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { incidentAccess } from "@/lib/incidents/access";
import { DAMAGE_AREAS, INJURY_NOTE_MAX, PHOTO_TAGS, type DamageArea, type DamageLevel, type PersonRole, type PhotoTag } from "@/lib/incidents/types";
import {
  addIncidentEvent,
  addIncidentParty,
  createIncident,
  deleteIncidentParty,
  getIncidentDetail,
  getMyDriverId,
  insertIncidentInjury,
  updateIncident,
  uploadIncidentPhoto,
} from "@/services/incidents.service";
import { listOpenDriverVehicleAssignments } from "@/services/driver-vehicle-assignment.service";
import { listMyStaffTrips } from "@/services/staff-trips.service";
import { listVehicles } from "@/services/vehicles.service";
import { getErrorMessage } from "@/utils/errors";

type QueuedPhoto = { key: string; file: File; tag: PhotoTag; damageArea: DamageArea | null };

const SELECT_CLASS =
  "min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type GeoResult = { lat: number; lon: number; accuracy: number };
export function captureLocation(): Promise<GeoResult> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("Location is not available on this device. Type the address instead."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) =>
        reject(
          new Error(
            e.code === e.PERMISSION_DENIED
              ? "Location permission was denied. Type the address instead."
              : e.code === e.TIMEOUT
                ? "Location timed out. Try again or type the address."
                : "Could not get your location. Type the address instead."
          )
        ),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 }
    );
  });
}

export function DriverIncidentForm({ incidentId, listPath = "/driver/incidents" }: { incidentId?: string; listPath?: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const organisationId = useActiveOrgId();
  const { activeRole, isPlatformOwner, canModule } = useOrg();
  const access = incidentAccess(activeRole, isPlatformOwner, canModule);
  const editing = Boolean(incidentId);

  const [open, setOpen] = useState<number>(1);
  const [form, setForm] = useState<IncidentFormState>(() => emptyForm());
  const [others, setOthers] = useState<OtherPartyDraft[]>([]);
  const [passengers, setPassengers] = useState<PersonDraft[]>([]);
  const [witnesses, setWitnesses] = useState<PersonDraft[]>([]);
  const [injuries, setInjuries] = useState<InjuryDraft[]>([]);
  const [photos, setPhotos] = useState<QueuedPhoto[]>([]);
  const [photoTag, setPhotoTag] = useState<PhotoTag>("scene_wide");
  const [photoArea, setPhotoArea] = useState<DamageArea>("front");
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(!editing);
  const [vehiclePicked, setVehiclePicked] = useState(false);
  const set = <K extends keyof IncidentFormState>(k: K, v: IncidentFormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const driverQuery = useQuery({
    queryKey: ["incident-my-driver", organisationId],
    queryFn: () => getMyDriverId(organisationId!),
    enabled: Boolean(organisationId),
  });
  const driverId = driverQuery.data ?? null;

  const vehiclesQuery = useQuery({
    queryKey: ["incident-vehicles", organisationId],
    queryFn: () => listVehicles(organisationId!),
    enabled: Boolean(organisationId),
  });
  const assignQuery = useQuery({
    queryKey: ["incident-my-assignment", organisationId, driverId],
    queryFn: () => listOpenDriverVehicleAssignments(organisationId!),
    enabled: Boolean(organisationId) && Boolean(driverId),
  });
  const tripsQuery = useQuery({
    queryKey: ["incident-trips", organisationId],
    // SAST today, plus the next day so an in-progress trip that started yesterday evening still shows.
    queryFn: () => listMyStaffTrips(organisationId!, dayjs(sastNowParts().date).subtract(1, "day").format("YYYY-MM-DD"), dayjs(sastNowParts().date).add(1, "day").format("YYYY-MM-DD")),
    enabled: Boolean(organisationId) && Boolean(driverId),
  });

  const detailQuery = useQuery({
    queryKey: ["incident-detail", organisationId, incidentId],
    queryFn: () => getIncidentDetail(organisationId!, incidentId!, access),
    enabled: editing && Boolean(organisationId),
  });
  const existing = detailQuery.data ?? null;

  useEffect(() => {
    if (existing && !loaded) {
      setForm(formFromIncident(existing.incident));
      setLoaded(true);
    }
  }, [existing, loaded]);

  // Default the vehicle to the driver's open assignment (the selector stays as a fallback).
  const assignedVehicleId = useMemo(
    () => (assignQuery.data ?? []).find((a) => a.driver_id === driverId)?.vehicle_id ?? "",
    [assignQuery.data, driverId]
  );
  // Vehicle priority: in-progress trip, then the standing assignment, then the next trip TODAY (SAST).
  const todayIso = sastNowParts().date;
  const pick = useMemo(() => pickIncidentTrip(tripsQuery.data ?? [], todayIso), [tripsQuery.data, todayIso]);
  const prefillVehicle = resolveIncidentVehicle({ activeVehicleId: pick.activeVehicleId, assignedVehicleId, nextTripVehicleId: pick.nextTripVehicleId });
  useEffect(() => {
    if (editing) return;
    // Re-evaluated whenever any source resolves, so a late higher-priority source replaces a lower one.
    setForm((f) => ({
      ...f,
      trip_id: f.trip_id || pick.activeTripId,
      vehicle_id: vehiclePicked ? f.vehicle_id : prefillVehicle || f.vehicle_id,
    }));
  }, [pick.activeTripId, prefillVehicle, editing, vehiclePicked]);

  const occurredIso = /^\d{4}-\d{2}-\d{2}$/.test(form.date) && /^\d{2}:\d{2}$/.test(form.time) ? sastToIso(form.date, form.time) : null;
  const view = occurredIso
    ? deadlineView({ occurredAt: occurredIso, anyInjuryOrFatality: form.any_injury || form.any_fatality, reportedAtScene: form.police_reported && form.police_report_channel === "at_scene", policeReported: form.police_reported })
    : null;

  async function locate() {
    setGeoBusy(true);
    setGeoError(null);
    try {
      const g = await captureLocation();
      setForm((f) => ({ ...f, latitude: g.lat, longitude: g.lon, location_accuracy_m: Math.round(g.accuracy) }));
    } catch (e) {
      setGeoError(e instanceof Error ? e.message : "Could not get your location.");
    } finally {
      setGeoBusy(false);
    }
  }

  const save = useMutation({
    mutationFn: async (submit: boolean) => {
      if (!organisationId) throw new Error("No organisation selected");
      const problems = submit ? validateForSubmit(form) : [!form.vehicle_id && "Choose the vehicle.", !form.description.trim() && "Describe what happened."].filter(Boolean) as string[];
      const injuryProblems = form.any_injury || form.any_fatality ? injuries.map(validateInjury).filter(Boolean) as string[] : [];
      if (problems.length || injuryProblems.length) {
        setErrors([...problems, ...injuryProblems]);
        throw new Error("validation");
      }
      setErrors([]);

      const base = buildIncidentInput(form, { organisationId, driverId, submit });
      const police = buildPoliceFields(form);
      let id = incidentId ?? "";
      const failures: string[] = [];

      if (!editing) {
        const created = await createIncident(base);
        id = created.id;
        await addIncidentEvent(organisationId, id, "created", { toStatus: created.status });
        if (form.police_reported || form.police_station_name) await updateIncident(organisationId, id, police);
        if (submit) await addIncidentEvent(organisationId, id, "submitted", { fromStatus: "draft", toStatus: base.status ?? "reported" });
      } else if (existing) {
        const prev = existing.incident;
        const { organisation_id: _o, status: _s, ...rest } = base;
        void _o;
        void _s;
        const wasDraft = prev.status === "draft";
        const nextStatus = submit && wasDraft ? base.status! : form.police_reported && prev.status === "reported" ? "police_reported" : prev.status;
        await updateIncident(organisationId, id, { ...rest, ...police, status: nextStatus } as never);
        if (submit && wasDraft) await addIncidentEvent(organisationId, id, "submitted", { fromStatus: "draft", toStatus: nextStatus });
        else if (nextStatus !== prev.status) await addIncidentEvent(organisationId, id, "status_changed", { fromStatus: prev.status, toStatus: nextStatus });
        if (form.police_reported && (!prev.police_reported || prev.police_ref_number !== (police.police_ref_number ?? null))) {
          await addIncidentEvent(organisationId, id, "police_updated", { note: "Police details updated" });
        }
      }

      const run = async (label: string, fn: () => Promise<unknown>) => {
        try {
          await fn();
        } catch (e) {
          failures.push(`${label}: ${getErrorMessage(e)}`);
        }
      };
      for (const p of others.filter((p) => p.full_name.trim())) await run("Other party", () => addIncidentParty(organisationId, id, otherPartyToInput(p)));
      for (const p of passengers.filter((p) => p.full_name.trim())) await run("Passenger", () => addIncidentParty(organisationId, id, passengerToInput(p)));
      for (const p of witnesses.filter((p) => p.full_name.trim())) await run("Witness", () => addIncidentParty(organisationId, id, witnessToInput(p)));
      if (form.any_injury || form.any_fatality) {
        // Write-only: injury rows are never read back for a driver.
        for (const d of injuries.filter((d) => d.person_label.trim())) await run("Injury", () => insertIncidentInjury(organisationId, id, injuryToInput(d)));
      }
      for (const p of photos) {
        await run("Photo", async () => {
          const file = await compressImage(p.file);
          if (file.size > MAX_UPLOAD_BYTES) throw new Error("File must be 10 MB or smaller");
          await uploadIncidentPhoto(organisationId, id, file, p.tag, { damageArea: p.damageArea });
        });
      }
      return { id, failures, submit };
    },
    onSuccess: async ({ id, failures, submit }) => {
      await queryClient.invalidateQueries({ queryKey: ["driver-incidents"] });
      await queryClient.invalidateQueries({ queryKey: ["incident-detail"] });
      if (failures.length) {
        toast.error(`Saved, but some items did not upload: ${failures.join("; ")}`);
        router.replace(`${listPath}/${id}`);
        return;
      }
      toast.success(submit ? "Report submitted" : "Draft saved");
      router.push(listPath);
    },
    onError: (e) => {
      if (e instanceof Error && e.message === "validation") return;
      toast.error(getErrorMessage(e));
    },
  });

  if (editing && (detailQuery.isLoading || !loaded)) return <p className="text-sm text-muted-foreground">Loading report…</p>;
  if (editing && !existing) return <p className="text-sm text-muted-foreground">Report not found.</p>;

  const busy = save.isPending;
  const gotGps = form.latitude !== null && form.longitude !== null;
  const formDateTime = formatDateTimeParts(form.date, form.time);
  const next = (n: number) => () => setOpen(n);
  const toggle = (n: number) => () => setOpen((o) => (o === n ? 0 : n));

  return (
    <form
      className="driver-incident-page min-w-0 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(true);
      }}
    >
      {existing ? (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{existing.incident.reference_code}</span>
        </p>
      ) : null}
      {view ? <IncidentDeadlineBanner view={view} policeReported={form.police_reported} /> : null}

      {errors.length ? (
        <ul role="alert" className="space-y-1 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm">
          {errors.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      ) : null}

      {/* 1. Scene and vehicle */}
      <FormSection step={1} title="Scene and vehicle" open={open === 1} onToggle={toggle(1)} onNext={next(2)}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date" htmlFor="inc-date">
            <IsoDateInput id="inc-date" value={form.date} onChange={(v) => set("date", v)} label="Date of incident" />
          </Field>
          <Field label="Time (SAST)" htmlFor="inc-time">
            <Input id="inc-time" type="time" value={form.time} onChange={(e) => set("time", e.target.value)} className="min-h-11" />
          </Field>
        </div>
        {formDateTime ? (
          <p className="-mt-1 text-xs text-muted-foreground tabular-nums" data-testid="incident-when">
            {formDateTime} SAST
          </p>
        ) : null}

        <div className="space-y-2">
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => void locate()} disabled={geoBusy}>
            <Crosshair className="mr-2 size-4" aria-hidden />
            {geoBusy ? "Getting location…" : gotGps ? "Update GPS location" : "Capture GPS location"}
          </Button>
          {gotGps ? (
            <p className="text-sm tabular-nums" data-testid="gps-readout">
              {form.latitude!.toFixed(5)}, {form.longitude!.toFixed(5)}{" "}
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs">±{form.location_accuracy_m ?? "?"} m</span>
            </p>
          ) : null}
          {geoError ? (
            <p role="alert" className="text-sm text-destructive">
              {geoError}
            </p>
          ) : null}
        </div>
        <TextInput id="inc-address" label="Address or landmark" value={form.location_address} onChange={(v) => set("location_address", v)} />

        <Field label="Vehicle" htmlFor="inc-vehicle">
          <select id="inc-vehicle" className={SELECT_CLASS} value={form.vehicle_id} onChange={(e) => {
              setVehiclePicked(true);
              set("vehicle_id", e.target.value);
            }}>
            <option value="">Choose the vehicle</option>
            {(vehiclesQuery.data ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.registration_number ? `${v.registration_number} · ${v.name}` : v.name}
              </option>
            ))}
          </select>
        </Field>
        {(tripsQuery.data ?? []).length ? (
          <Field label="Trip (optional)" htmlFor="inc-trip">
            <select id="inc-trip" className={SELECT_CLASS} value={form.trip_id} onChange={(e) => set("trip_id", e.target.value)}>
              <option value="">No trip</option>
              {(tripsQuery.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {formatSastDateTime(t.planned_start)}
                  {t.area_text ? ` · ${t.area_text}` : ""}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        <Field label="What happened?" htmlFor="inc-desc">
          <Textarea id="inc-desc" value={form.description} onChange={(e) => set("description", e.target.value)} rows={4} required />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <TextInput id="inc-weather" label="Weather (optional)" value={form.weather_conditions} onChange={(v) => set("weather_conditions", v)} />
          <TextInput id="inc-road" label="Road surface (optional)" value={form.road_surface} onChange={(v) => set("road_surface", v)} />
        </div>
      </FormSection>

      {/* 2. Damage */}
      <FormSection step={2} title="Damage and driveability" open={open === 2} onToggle={toggle(2)} onNext={next(3)}>
        <YesNo legend="Is the vehicle driveable?" value={form.vehicle_driveable} onChange={(v) => set("vehicle_driveable", v)} />
        <div className="space-y-3" role="group" aria-label="Damage checklist">
          {DAMAGE_AREAS.map((area) => (
            <fieldset key={area} className="space-y-1.5">
              <legend className="text-sm font-medium">{DAMAGE_AREA_LABELS[area]}</legend>
              <div className="grid grid-cols-3 gap-2">
                {DAMAGE_LEVELS.map((lv) => {
                  const on = form.damage_checklist[area] === lv.value;
                  return (
                    <button
                      key={lv.value}
                      type="button"
                      aria-pressed={on}
                      aria-label={`${DAMAGE_AREA_LABELS[area]}: ${lv.label}`}
                      onClick={() => set("damage_checklist", { ...form.damage_checklist, [area]: lv.value as DamageLevel })}
                      className={
                        "min-h-11 rounded-lg border text-sm font-medium motion-safe:transition-colors motion-safe:duration-150 " +
                        (on
                          ? lv.value === "ok"
                            ? "border-emerald-600 bg-emerald-600/15"
                            : lv.value === "damaged"
                              ? "border-amber-500 bg-amber-500/15"
                              : "border-destructive bg-destructive/15"
                          : "bg-background hover:bg-muted")
                      }
                    >
                      {lv.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <div className="space-y-3 rounded-lg border p-3">
          <p className="text-sm font-medium">Tow details (optional)</p>
          <TextInput id="inc-tow-co" label="Tow company" value={form.tow_company} onChange={(v) => set("tow_company", v)} />
          <div className="grid grid-cols-2 gap-3">
            <TextInput id="inc-tow-reg" label="Truck registration" value={form.tow_truck_reg} onChange={(v) => set("tow_truck_reg", v)} />
            <TextInput id="inc-tow-driver" label="Tow driver" value={form.tow_driver_name} onChange={(v) => set("tow_driver_name", v)} />
          </div>
        </div>
      </FormSection>

      {/* 3. Parties, passengers, injuries, witnesses */}
      <FormSection step={3} title="Other parties, passengers and injuries" open={open === 3} onToggle={toggle(3)} onNext={next(4)}>
        {existing?.parties.length ? (
          <ul className="space-y-2" aria-label="Saved people">
            {existing.parties.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  {p.full_name} <span className="text-muted-foreground">({p.party_kind.replace("_", " ")})</span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11"
                  aria-label={`Remove ${p.full_name}`}
                  onClick={() => void deleteIncidentParty(organisationId!, p.id).then(() => queryClient.invalidateQueries({ queryKey: ["incident-detail"] }))}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Other parties</h3>
          {others.map((p, i) => {
            const upd = (patch: Partial<OtherPartyDraft>) => setOthers((l) => l.map((x) => (x.key === p.key ? { ...x, ...patch } : x)));
            return (
              <RepeatCard key={p.key} title={`Other party ${i + 1}`} onRemove={() => setOthers((l) => l.filter((x) => x.key !== p.key))}>
                <TextInput id={`op-name-${p.key}`} label="Driver name" value={p.full_name} onChange={(v) => upd({ full_name: v })} />
                <div className="grid grid-cols-2 gap-3">
                  <TextInput id={`op-id-${p.key}`} label="ID number" value={p.id_number} onChange={(v) => upd({ id_number: v })} inputMode="numeric" />
                  <TextInput id={`op-phone-${p.key}`} label="Phone" value={p.phone} onChange={(v) => upd({ phone: v })} type="tel" inputMode="tel" />
                </div>
                <TextInput id={`op-email-${p.key}`} label="Email" value={p.email} onChange={(v) => upd({ email: v })} type="email" inputMode="email" />
                <TextInput id={`op-addr-${p.key}`} label="Address" value={p.address} onChange={(v) => upd({ address: v })} />
                <div className="grid grid-cols-2 gap-3">
                  <TextInput id={`op-own-${p.key}`} label="Owner, if different" value={p.owner_name} onChange={(v) => upd({ owner_name: v })} />
                  <TextInput id={`op-ownc-${p.key}`} label="Owner contact" value={p.owner_contact} onChange={(v) => upd({ owner_contact: v })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <TextInput id={`op-reg-${p.key}`} label="Vehicle reg" value={p.vehicle_reg} onChange={(v) => upd({ vehicle_reg: v })} />
                  <TextInput id={`op-make-${p.key}`} label="Make" value={p.vehicle_make} onChange={(v) => upd({ vehicle_make: v })} />
                  <TextInput id={`op-model-${p.key}`} label="Model" value={p.vehicle_model} onChange={(v) => upd({ vehicle_model: v })} />
                  <TextInput id={`op-col-${p.key}`} label="Colour" value={p.vehicle_colour} onChange={(v) => upd({ vehicle_colour: v })} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <TextInput id={`op-ins-${p.key}`} label="Insurer" value={p.insurer_name} onChange={(v) => upd({ insurer_name: v })} />
                  <TextInput id={`op-pol-${p.key}`} label="Policy number" value={p.policy_number} onChange={(v) => upd({ policy_number: v })} />
                </div>
              </RepeatCard>
            );
          })}
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => setOthers((l) => [...l, emptyOtherParty()])}>
            Add other party
          </Button>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Passengers</h3>
          <Field label="Passengers in our vehicle" htmlFor="inc-pax">
            <Input id="inc-pax" type="number" min={0} inputMode="numeric" value={form.passenger_count} onChange={(e) => set("passenger_count", Math.max(0, Number(e.target.value) || 0))} className="min-h-11" />
          </Field>
          {passengers.map((p, i) => (
            <RepeatCard key={p.key} title={`Passenger ${i + 1}`} onRemove={() => setPassengers((l) => l.filter((x) => x.key !== p.key))}>
              <TextInput id={`pa-name-${p.key}`} label="Name" value={p.full_name} onChange={(v) => setPassengers((l) => l.map((x) => (x.key === p.key ? { ...x, full_name: v } : x)))} />
              <TextInput id={`pa-phone-${p.key}`} label="Contact" value={p.phone} onChange={(v) => setPassengers((l) => l.map((x) => (x.key === p.key ? { ...x, phone: v } : x)))} type="tel" inputMode="tel" />
            </RepeatCard>
          ))}
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => setPassengers((l) => [...l, emptyPerson()])}>
            Add passenger
          </Button>
        </div>

        <div className="space-y-3">
          <YesNo
            legend="Was anyone injured?"
            value={form.any_injury || form.any_fatality}
            onChange={(v) => setForm((f) => ({ ...f, any_injury: v, any_fatality: v ? f.any_fatality : false }))}
            hint="Drives the 24-hour legal police reporting deadline."
          />
          <YesNo
            legend="Was anyone killed?"
            value={form.any_fatality}
            onChange={(v) => setForm((f) => ({ ...f, any_fatality: v, any_injury: v ? true : f.any_injury }))}
            hint="Drives the 24-hour legal police reporting deadline."
          />
          {form.any_injury || form.any_fatality ? (
            <div className="space-y-3" data-testid="injury-section">
              <p className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm" data-testid="popia-notice">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>Injury notes are restricted to organisation admins only and will not be shown back after saving.</span>
              </p>
              {injuries.map((d, i) => {
                const upd = (patch: Partial<InjuryDraft>) => setInjuries((l) => l.map((x) => (x.key === d.key ? { ...x, ...patch } : x)));
                return (
                  <RepeatCard key={d.key} title={`Injury ${i + 1}`} onRemove={() => setInjuries((l) => l.filter((x) => x.key !== d.key))}>
                    <Field label="Who" htmlFor={`in-role-${d.key}`}>
                      <select id={`in-role-${d.key}`} className={SELECT_CLASS} value={d.person_role} onChange={(e) => upd({ person_role: e.target.value as PersonRole })}>
                        {(Object.keys(PERSON_ROLE_LABELS) as PersonRole[]).map((r) => (
                          <option key={r} value={r}>
                            {PERSON_ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <TextInput id={`in-label-${d.key}`} label="Name or description" value={d.person_label} onChange={(v) => upd({ person_label: v })} />
                    <YesNo legend="Taken to hospital?" value={d.taken_to_hospital} onChange={(v) => upd({ taken_to_hospital: v })} />
                    {d.taken_to_hospital ? <TextInput id={`in-hosp-${d.key}`} label="Hospital" value={d.hospital_name} onChange={(v) => upd({ hospital_name: v })} /> : null}
                    <Field label="Short note" htmlFor={`in-note-${d.key}`} hint={`${d.short_note.length}/${INJURY_NOTE_MAX}`}>
                      <Textarea id={`in-note-${d.key}`} rows={2} maxLength={INJURY_NOTE_MAX} value={d.short_note} onChange={(e) => upd({ short_note: e.target.value })} />
                    </Field>
                  </RepeatCard>
                );
              })}
              <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => setInjuries((l) => [...l, emptyInjury()])}>
                Add injury
              </Button>
            </div>
          ) : null}
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Witnesses</h3>
          {witnesses.map((p, i) => (
            <RepeatCard key={p.key} title={`Witness ${i + 1}`} onRemove={() => setWitnesses((l) => l.filter((x) => x.key !== p.key))}>
              <TextInput id={`wi-name-${p.key}`} label="Name" value={p.full_name} onChange={(v) => setWitnesses((l) => l.map((x) => (x.key === p.key ? { ...x, full_name: v } : x)))} />
              <TextInput id={`wi-phone-${p.key}`} label="Phone" value={p.phone} onChange={(v) => setWitnesses((l) => l.map((x) => (x.key === p.key ? { ...x, phone: v } : x)))} type="tel" inputMode="tel" />
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5" checked={p.is_passenger} onChange={(e) => setWitnesses((l) => l.map((x) => (x.key === p.key ? { ...x, is_passenger: e.target.checked } : x)))} />
                Was a passenger
              </label>
            </RepeatCard>
          ))}
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => setWitnesses((l) => [...l, emptyPerson()])}>
            Add witness
          </Button>
        </div>
      </FormSection>

      {/* 4. Photos */}
      <FormSection step={4} title="Photos" open={open === 4} onToggle={toggle(4)} onNext={next(5)}>
        {existing?.photos.length ? (
          <ul className="grid grid-cols-3 gap-2" aria-label="Saved photos">
            {existing.photos.map((p) => (
              <li key={p.id}>
                <PhotoThumb photo={p} />
              </li>
            ))}
          </ul>
        ) : null}
        <Field label="Photo type" htmlFor="inc-photo-tag">
          <select id="inc-photo-tag" className={SELECT_CLASS} value={photoTag} onChange={(e) => setPhotoTag(e.target.value as PhotoTag)}>
            {PHOTO_TAGS.map((t) => (
              <option key={t} value={t}>
                {PHOTO_TAG_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        {photoTag === "damage_area" ? (
          <Field label="Damage area" htmlFor="inc-photo-area">
            <select id="inc-photo-area" className={SELECT_CLASS} value={photoArea} onChange={(e) => setPhotoArea(e.target.value as DamageArea)}>
              {DAMAGE_AREAS.map((a) => (
                <option key={a} value={a}>
                  {DAMAGE_AREA_LABELS[a]}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <div>
          <Label htmlFor="inc-photo-file" className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border bg-background text-sm font-medium hover:bg-muted">
            <Camera className="size-4" aria-hidden />
            Take or choose photo
          </Label>
          <input
            id="inc-photo-file"
            type="file"
            accept="image/*,application/pdf"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (f.size > MAX_UPLOAD_BYTES * 3) {
                toast.error("That file is too large.");
                return;
              }
              setPhotos((l) => [...l, { key: Math.random().toString(36).slice(2), file: f, tag: photoTag, damageArea: photoTag === "damage_area" ? photoArea : null }]);
            }}
          />
        </div>
        {photos.length ? (
          <ul className="space-y-2" aria-label="Photos to upload">
            {photos.map((p) => (
              <li key={p.key} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  {PHOTO_TAG_LABELS[p.tag]} <span className="text-muted-foreground">· {Math.round(p.file.size / 1024)} KB</span>
                </span>
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => setPhotos((l) => l.filter((x) => x.key !== p.key))}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-xs text-muted-foreground">Photos are compressed on your phone and stored privately. They upload when you save.</p>
      </FormSection>

      {/* 5. Police */}
      <FormSection step={5} title="Police (SAPS)" open={open === 5} onToggle={toggle(5)}>
        {view ? <IncidentDeadlineBanner view={view} policeReported={form.police_reported} /> : null}
        {gotGps ? (
          <NearestSapsPanel lat={form.latitude!} lon={form.longitude!} selectedName={form.police_station_name} onSelect={(s) => setForm((f) => applyStation(f, s))} />
        ) : (
          <p className="text-sm text-muted-foreground">Capture your GPS location in step 1 to see the nearest police stations. You can also enter a station below, or call 10111.</p>
        )}

        <YesNo legend="Reported to the police?" value={form.police_reported} onChange={(v) => set("police_reported", v)} />
        <TextInput id="inc-station" label="Police station" value={form.police_station_name} onChange={(v) => setForm((f) => ({ ...f, police_station_name: v, police_station_lat: v === f.police_station_name ? f.police_station_lat : null, police_station_lon: v === f.police_station_name ? f.police_station_lon : null }))} />
        {form.police_reported ? (
          <>
            <Field label="How was it reported?" htmlFor="inc-channel">
              <select id="inc-channel" className={SELECT_CLASS} value={form.police_report_channel} onChange={(e) => set("police_report_channel", e.target.value as IncidentFormState["police_report_channel"])}>
                <option value="">Choose</option>
                {(Object.keys(CHANNEL_LABELS) as Array<keyof typeof CHANNEL_LABELS>).map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABELS[c]}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-[7rem_1fr] gap-3">
              <Field label="Reference type" htmlFor="inc-ref-type">
                <select id="inc-ref-type" className={SELECT_CLASS} value={form.police_ref_type} onChange={(e) => set("police_ref_type", e.target.value as IncidentFormState["police_ref_type"])}>
                  <option value="">-</option>
                  <option value="AR">AR</option>
                  <option value="CAS">CAS</option>
                  <option value="CRN">CRN</option>
                </select>
              </Field>
              <TextInput id="inc-ref-no" label="Reference number" value={form.police_ref_number} onChange={(v) => set("police_ref_number", v)} />
            </div>
            <TextInput id="inc-officer" label="Officer name" value={form.police_officer_name} onChange={(v) => set("police_officer_name", v)} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date reported" htmlFor="inc-pol-date">
                <IsoDateInput id="inc-pol-date" value={form.police_reported_date} onChange={(v) => set("police_reported_date", v)} label="Date reported to police" />
              </Field>
              <Field label="Time (SAST)" htmlFor="inc-pol-time">
                <Input id="inc-pol-time" type="time" value={form.police_reported_time} onChange={(e) => set("police_reported_time", e.target.value)} className="min-h-11" />
              </Field>
            </div>
            <YesNo legend="Did police attend the scene?" value={form.police_attended_scene} onChange={(v) => set("police_attended_scene", v)} />
          </>
        ) : null}
      </FormSection>

      <div className="driver-incident-actions grid grid-cols-2 gap-3" data-testid="incident-actions">
        <Button type="button" variant="outline" className="min-h-12" disabled={busy} onClick={() => save.mutate(false)}>
          {busy ? "Saving…" : "Save draft"}
        </Button>
        <Button type="submit" className="min-h-12" disabled={busy}>
          {busy ? "Saving…" : editing && existing?.incident.status !== "draft" ? "Save changes" : "Submit report"}
        </Button>
      </div>
    </form>
  );
}
