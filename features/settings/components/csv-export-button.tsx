"use client";

import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { downloadCsv, toCsv } from "@/features/reports/lib/csv";
import type { CsvTable } from "@/features/settings/lib/insights-branding";
import { readOrgFlag } from "@/services/org-extras.service";

/**
 * "Export CSV" for a list (N10). Renders nothing unless org_settings.feature_csv_export is on, and
 * org_settings is only readable by admin and manager, so everyone else never sees it. The file is
 * built by the caller from rows already on screen, so it cannot hold more than the screen shows.
 */
export function CsvExportButton({ organisationId, filename, build, disabled }: { organisationId: string | null | undefined; filename: string; build: () => CsvTable; disabled?: boolean }) {
  const q = useQuery({
    queryKey: ["csv-export-flag", organisationId ?? "none"],
    queryFn: () => readOrgFlag(organisationId!, "feature_csv_export"),
    enabled: Boolean(organisationId),
    retry: false,
    staleTime: 60_000,
  });
  if (q.data !== true) return null;
  return (
    <Button
      type="button"
      variant="outline"
      className="min-h-11"
      disabled={disabled}
      onClick={() => {
        const t = build();
        const day = new Date().toISOString().slice(0, 10);
        downloadCsv(`${filename}-${day}`, toCsv(t.headers, t.rows));
      }}
    >
      <Download className="size-4" aria-hidden /> Export CSV
    </Button>
  );
}
