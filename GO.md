# GO.md: Driver nav: Fuel tab

Branch: `feat/driver-fuel-tab` (cut from `main` at `2b6631e`).

## Goal
Drivers should be able to reach the existing `/driver/fuel` page (route file: `app/(driver)/driver/fuel/page.tsx`) from the driver bottom nav. Add a **"Fuel"** tab with `href: "/driver/fuel"` to the driver nav in `components/layout/driver-shell.tsx`, next to Today, Log, Mine, Week and Profile.

## Current structure of components/layout/driver-shell.tsx (on this branch)
- The tabs are a module-level const array `DRIVER_TABS`:
  ```ts
  const DRIVER_TABS = [
    { href: "/driver", label: "Today", icon: Home, exact: true },
    { href: "/driver/log", label: "Log", icon: PenLine },
    { href: "/driver/submissions", label: "Mine", icon: ListChecks },
    { href: "/driver/week", label: "Week", icon: CalendarDays },
    { href: "/driver/profile", label: "Profile", icon: CircleUser },
  ] as const;
  ```
- Icons are imported from `lucide-react` (`CalendarDays, CircleUser, Home, ListChecks, LogOut, PenLine`). lucide-react has a `Fuel` icon; use it (or another fitting lucide icon).
- `DriverBottomNav()` renders the fixed bottom `<nav>` and maps `DRIVER_TABS` to `next/link` `Link`s. Each link is `flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-2 text-[11px]`, with a `size-5` icon and a `truncate font-medium` label. The inner row is `mx-auto flex max-w-lg items-stretch justify-around px-1 pt-1`.
- Active-state logic in `DriverBottomNav`:
  ```ts
  const active =
    "exact" in tab && tab.exact
      ? pathname === tab.href
      : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
  ```
  Active links use `text-foreground` and `stroke-[2.25px]` on the icon; inactive use `text-muted-foreground hover:text-foreground`.
- `DriverShell` wraps `DriverHeader`, `<main>` and `DriverBottomNav`.

## What to do
1. Add one entry to `DRIVER_TABS`: `{ href: "/driver/fuel", label: "Fuel", icon: Fuel }` (no `exact`, so the existing prefix active-state logic applies on `/driver/fuel` and its sub-paths). Suggested position: after **Week** and before **Profile** (Today, Log, Mine, Week, Fuel, Profile). Don't change the other entries.
2. Add `Fuel` to the `lucide-react` import.
3. Match the existing tab pattern and active-state logic exactly. Don't add special-case markup for Fuel.
4. Mobile: keep it mobile friendly. Check that **six tabs fit on a 360px-wide screen** (labels not cut off by `truncate`, no overlap, 44px min tap height kept). Only if needed, adjust label size or horizontal spacing/padding slightly (e.g. tab `px-1` or `text-[11px]`). Don't redesign the nav.
5. **UI only.** No DB, migration, API, RLS or price changes. Drivers must never see prices: the tab is only a link and must not show any amount or price.

## Tests
- Driver nav tests exist: `tests/unit/driver-shell-theme.test.tsx` renders `DriverShell` and already checks `screen.getByRole("link", { name: "Log" })`. Add an assertion there (or a small new test) that a link named **"Fuel"** exists with `href="/driver/fuel"`.
- `tests/unit/driver-no-prices-ui.test.tsx` checks the driver fuel page shows no prices. Keep it passing; don't weaken it.

## Checks (all must pass)
- `npx tsc --noEmit`
- `npm run lint`
- `npm test` (vitest run)

## Finish
1. **Delete GO.md** in the final commit.
2. Commit and push to `feat/driver-fuel-tab`.
3. Open a **DRAFT** PR to `main` titled **"Driver nav: Fuel tab"**, with a short description (what changed, the 360px check, test/lint/tsc results).
4. **Do not merge.** No deploy, no DB changes.
