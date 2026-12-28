import { z } from "zod";

import { PAY_MODES } from "@/lib/profitability/engine";

const amount = z.number().finite().min(0).max(1_000_000);

/**
 * Input for saving a pay config. `inherit` (drivers only) removes the override so the driver
 * follows the organisation default. A null driverId edits the organisation default.
 */
export const payConfigInputSchema = z
  .object({
    driverId: z.string().uuid().nullable(),
    mode: z.enum([...PAY_MODES, "inherit"]),
    perTripAmount: amount.nullable().optional(),
    percentRevenue: z.number().finite().min(0).max(100).nullable().optional(),
    flatPeriodAmount: amount.nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === "inherit" && v.driverId === null) {
      ctx.addIssue({ code: "custom", path: ["mode"], message: "The organisation default cannot inherit." });
    }
    const need = (field: "perTripAmount" | "percentRevenue" | "flatPeriodAmount", when: string) => {
      if (v.mode === when && (v[field] === null || v[field] === undefined)) {
        ctx.addIssue({ code: "custom", path: [field], message: "Enter an amount." });
      }
    };
    need("perTripAmount", "per_trip");
    need("percentRevenue", "percent_revenue");
    need("flatPeriodAmount", "flat_period");
  });

export type PayConfigInput = z.infer<typeof payConfigInputSchema>;
