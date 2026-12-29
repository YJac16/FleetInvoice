import { z } from "zod";

import { FAULT_VALUES, isIsoDate } from "@/lib/profitability/engine";

const isoDate = z.string().refine(isIsoDate, "Use a valid date.");
const amount = z.coerce.number().finite("Enter an amount.").min(0, "Amount cannot be negative.").max(100_000_000, "Amount is too large.");

/**
 * One editable cost item. Finance needs a start date (end date = when it is paid off).
 * Insurance is a monthly amount (dates optional). Custom is named, monthly or once-off.
 */
export const costItemInputSchema = z
  .object({
    id: z.string().uuid().nullable().optional(),
    vehicleId: z.string().uuid("Choose a vehicle."),
    kind: z.enum(["finance", "insurance", "custom"]),
    name: z.string().trim().max(80, "Name is too long.").optional(),
    frequency: z.enum(["monthly", "once_off"]).default("monthly"),
    amount,
    startDate: isoDate.nullable().optional(),
    endDate: isoDate.nullable().optional(),
  })
  .superRefine((v, ctx) => {
    const issue = (message: string, path: string) => ctx.addIssue({ code: "custom", message, path: [path] });
    if (v.kind === "custom" && !v.name) issue("Name the cost (for example Tracker).", "name");
    if (v.kind === "finance" && !v.startDate) issue("Enter the date the instalments start.", "startDate");
    if (v.kind === "custom" && v.frequency === "once_off" && !v.startDate) issue("Enter the date of the cost.", "startDate");
    if (v.startDate && v.endDate && v.endDate < v.startDate) issue("End date must be after the start date.", "endDate");
  });
export type CostItemInput = z.infer<typeof costItemInputSchema>;

export const faultInputSchema = z.object({
  incidentId: z.string().uuid(),
  value: z.enum(FAULT_VALUES),
});
