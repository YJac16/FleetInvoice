"use client";

/**
 * SLOT: "Dashboard" settings section (role dashboard, part 2). Rendered after
 * Theme in Settings > My account (office roles) and on the driver Settings
 * page. Part 1 leaves it empty on purpose; part 2 fills it with the card picker.
 */
export function DashboardSettingsSlot({ audience }: { audience: "office" | "driver" }) {
  return <div data-slot="dashboard-settings" data-audience={audience} hidden />;
}
