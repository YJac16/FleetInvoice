export const PLATFORM_TABS = [
  { id: "overview", label: "Overview" },
  { id: "organisations", label: "Organisations" },
  { id: "flags", label: "Feature Flags" },
  { id: "audit", label: "Audit log" },
] as const;
export type PlatformTabId = (typeof PLATFORM_TABS)[number]["id"];

export function parsePlatformTab(value: string | string[] | null | undefined): PlatformTabId {
  const v = Array.isArray(value) ? value[0] : value;
  return PLATFORM_TABS.find((t) => t.id === v)?.id ?? "overview";
}

export function platformTabHref(id: PlatformTabId): string {
  return id === "overview" ? "/platform" : `/platform?tab=${id}`;
}
