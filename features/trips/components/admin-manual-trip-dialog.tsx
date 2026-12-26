"use client";

import { IsoDateInput } from "@/components/shared/sast-date-input";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/forms/form-dialog";
import { BusyButton } from "@/components/ui/busy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LabelledSelect } from "@/features/trips/components/labelled-select";
import { Textarea } from "@/components/ui/textarea";
import { useTripPriceDraft } from "@/features/billing/lib/use-trip-price-draft";
import { formatVehicleOptionLabel } from "@/features/trips/lib/staff-waybill-form";
import { listActiveCompanies } from "@/services/companies.service";
import { listDrivers } from "@/services/drivers.service";
import { getTripRules } from "@/services/org-extras.service";
import { missingTripFields, tripRulesMessage } from "@/features/settings/lib/trip-rules";
import { adminCreateStaffTrip } from "@/services/trip-admin.service";
import { listVehicles } from "@/services/vehicles.service";
import { getErrorMessage } from "@/utils/errors";
import { queryKeys } from "@/utils/query";

type AdminManualTripDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organisationId: string;
  onCreated: () => void;
};

export function AdminManualTripDialog({
  open,
  onOpenChange,
  organisationId,
  onCreated,
}: AdminManualTripDialogProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("08:00");
  const [driverId, setDriverId] = useState("");
  const [pickup, setPickup] = useState("");
  const [dropoff, setDropoff] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [pax, setPax] = useState("1");
  const [vehicleId, setVehicleId] = useState("");
  const [km, setKm] = useState("");
  const [notes, setNotes] = useState("");
  const [markCompleted, setMarkCompleted] = useState(true);
  const areaText =
    pickup.trim() && dropoff.trim() ? `${pickup.trim()} → ${dropoff.trim()}` : "";
  const priceDraft = useTripPriceDraft({
    enabled: open,
    resetKey: open ? "create-trip" : "",
    organisationId,
    companyId,
    areaText,
    tripDate: date,
    existingUnitPrice: null,
  });
  const priceApplyRef = useRef(priceDraft.apply);
  priceApplyRef.current = priceDraft.apply;

  const driversQuery = useQuery({
    queryKey: queryKeys.drivers(organisationId),
    queryFn: () => listDrivers(organisationId),
    enabled: open,
  });

  const companiesQuery = useQuery({
    queryKey: queryKeys.companies(organisationId),
    queryFn: () => listActiveCompanies(organisationId),
    enabled: open,
  });

  const vehiclesQuery = useQuery({
    queryKey: queryKeys.vehicles(organisationId),
    queryFn: () => listVehicles(organisationId),
    enabled: open,
  });

  // Required trip fields (N6): empty rules unless feature_trip_rules is on.
  const rulesQuery = useQuery({
    queryKey: ["trip-rules", organisationId],
    queryFn: () => getTripRules(organisationId),
    enabled: open,
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const missing = missingTripFields(rulesQuery.data ?? { flagOn: false, required: [], format: null }, {
        vehicle: vehicleId,
        notes,
        total_km: km,
        pax_count: pax,
      });
      if (missing.length > 0) return Promise.reject(new Error(tripRulesMessage(missing)));
      return adminCreateStaffTrip({
        organisationId,
        driverId,
        date,
        time,
        pickup,
        dropoff,
        companyId,
        paxCount: Number(pax),
        vehicleId,
        totalKm: Number(km),
        notes,
        markCompleted,
        unitPrice: priceApplyRef.current.price,
        applyUnitPrice: priceApplyRef.current.apply,
      });
    },
    onSuccess: (result) => {
      if (result.duplicateWarning) {
        toast.warning("Trip created — a similar trip exists within 45 minutes.");
      } else {
        toast.success(markCompleted ? "Trip created and invoiced" : "Trip created");
      }
      onOpenChange(false);
      onCreated();
    },
    onError: (err) => toast.error(getErrorMessage(err)),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Create trip manually"
      description="Same fields as the driver log form. Not flagged as a driver submission."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <BusyButton
            pending={createMutation.isPending}
            pendingLabel="Creating…"
            onClick={() => createMutation.mutate()}
          >
            Create trip
          </BusyButton>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Date</Label>
            <IsoDateInput value={date} onChange={setDate} />
          </div>
          <div className="space-y-1.5">
            <Label>Time</Label>
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>Driver</Label>
          <LabelledSelect
            value={driverId}
            onValueChange={setDriverId}
            placeholder="Select driver"
            options={(driversQuery.data ?? []).map((d) => ({ value: d.id, label: d.full_name }))}
          />
        </div>

        <div className="space-y-1.5">
          <Label>Company</Label>
          <LabelledSelect
            value={companyId}
            onValueChange={setCompanyId}
            placeholder="Select company"
            options={(companiesQuery.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Pickup</Label>
            <Input value={pickup} onChange={(e) => setPickup(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Drop-off</Label>
            <Input value={dropoff} onChange={(e) => setDropoff(e.target.value)} />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="manual-price">Price (R)</Label>
          <Input
            id="manual-price"
            type="number"
            min={0}
            step="0.01"
            value={priceDraft.value}
            onChange={(e) => priceDraft.onChange(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">{priceDraft.hint}</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Pax</Label>
            <Input
              type="number"
              min={0}
              value={pax}
              onChange={(e) => setPax(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Km</Label>
            <Input
              type="number"
              min={0}
              value={km}
              onChange={(e) => setKm(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>Vehicle</Label>
          <LabelledSelect
            value={vehicleId}
            onValueChange={setVehicleId}
            placeholder="Select vehicle"
            options={(vehiclesQuery.data ?? []).map((v) => ({
              value: v.id,
              label: formatVehicleOptionLabel(v.registration_number, v.name),
            }))}
          />
        </div>

        <div className="space-y-1.5">
          <Label>Notes</Label>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={markCompleted}
            onChange={(e) => setMarkCompleted(e.target.checked)}
          />
          Mark completed and sync draft invoice line
        </label>
      </div>
    </FormDialog>
  );
}
