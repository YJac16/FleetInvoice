import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { DriverShell } from "@/components/layout/driver-shell";
import type { Profile } from "@/types";

vi.mock("@/features/notifications/actions", () => ({ getServerAlertData: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/driver/submissions",
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn(), resolvedTheme: "light" }),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("@/services/subscriptions.service", () => ({ listEntitledModules: vi.fn().mockResolvedValue([]) }));
vi.mock("@/services/driver-notifications.service", () => ({
  listMyDriverNotifications: vi.fn().mockResolvedValue([]),
  markNotificationRead: vi.fn(),
  unreadCount: () => 0,
}));
vi.mock("@/services/staff-trips.service", () => ({
  listMyStaffTrips: vi.fn().mockResolvedValue([]),
  heartbeatDriverPresence: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/services/gps.service", () => ({ ingestGpsPoints: vi.fn() }));

const profile = {
  id: "u1",
  email: "d@example.com",
  full_name: "Driver A",
  avatar_url: null,
  phone: null,
  is_platform_owner: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
} as Profile;

describe("driver bottom dock", () => {
  it("keeps the six tabs and routes, one active tab, and shows no rand amounts", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <DriverShell profile={profile} memberships={[]} activeOrganisationId="o1" isPlatformOwner={false}>
          <p>Body</p>
        </DriverShell>
      </QueryClientProvider>
    );
    const dock = container.querySelector("nav[data-bottom-nav]") as HTMLElement;
    expect(dock).toBeTruthy();
    const tabs = [...dock.querySelectorAll("a")];
    expect(tabs.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Today", "/driver"],
      ["Log", "/driver/log"],
      ["Mine", "/driver/submissions"],
      ["Week", "/driver/week"],
      ["Fuel", "/driver/fuel"],
      ["Profile", "/driver/profile"],
    ]);
    expect(dock.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(dock.querySelector('[aria-current="page"]')?.textContent).toBe("Mine");
    expect(dock.className).toContain("h-[66px]");
    expect(dock.className).toContain("rounded-[22px]");
    // DRIVERS NEVER SEE PRICES: no "R" amounts anywhere in the dock or header.
    expect(container.textContent).not.toMatch(/\bR\s?\d/);
    expect(dock.textContent).not.toMatch(/R\s?\d|rate|price/i);
  });
});
