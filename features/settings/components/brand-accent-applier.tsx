"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { useOrg } from "@/components/layout/org-context";
import { accentCss } from "@/features/settings/lib/insights-branding";
import { getBrandAccent } from "@/services/org-extras.service";

const STYLE_ID = "goops-brand-accent";

/**
 * Applies the org accent colour (N9) to the office app only. Mounted in the office shell, never in
 * the company portal or driver app, so client-facing pages keep the client's brand. Renders nothing,
 * and adds no style at all while the flag is off or no colour is saved.
 */
export function BrandAccentApplier() {
  const { activeOrganisationId } = useOrg();
  const q = useQuery({
    queryKey: ["brand-accent", activeOrganisationId ?? "none"],
    queryFn: () => getBrandAccent(activeOrganisationId!),
    enabled: Boolean(activeOrganisationId),
    retry: false,
    staleTime: 60_000,
  });
  const accent = q.data ?? null;
  useEffect(() => {
    document.getElementById(STYLE_ID)?.remove();
    if (!accent) return;
    const el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = accentCss(accent);
    document.head.appendChild(el);
    return () => el.remove();
  }, [accent]);
  return null;
}
