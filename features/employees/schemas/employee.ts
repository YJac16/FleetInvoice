import { z } from "zod";

import { ENTITY_STATUSES } from "@/lib/constants";

function coordinate(min: number, max: number, label: string) {
  return z
    .string()
    .optional()
    .refine(
      (v) => {
        const t = (v ?? "").trim();
        if (t === "") return true;
        const n = Number(t);
        return Number.isFinite(n) && n >= min && n <= max;
      },
      `${label} must be between ${min} and ${max}`
    );
}

export const employeeSchema = z.object({
  full_name: z.string().min(2, "Full name is required"),
  email: z.union([z.email("Enter a valid email"), z.literal("")]).optional(),
  phone: z.string().optional(),
  employee_number: z.string().optional(),
  company_id: z.string().optional(),
  site_id: z.string().optional(),
  home_address: z.string().optional(),
  // Kept as text in the form; "" = not set. Converted to numbers on save.
  home_latitude: coordinate(-90, 90, "Latitude"),
  home_longitude: coordinate(-180, 180, "Longitude"),
  profile_id: z.union([z.string().uuid(), z.literal("")]).optional(),
  status: z.enum(ENTITY_STATUSES),
});

export type EmployeeValues = z.infer<typeof employeeSchema>;
