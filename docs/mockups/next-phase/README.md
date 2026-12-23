# GoOps next-phase mockups

Static, standalone HTML. Open any file directly in a browser; no build step. Charts are inline SVG (no CDN needed). Fonts (Geist, Geist Mono, Source Serif 4) load from Google Fonts with system fallbacks. Tokens (colours, radius, sidebar, card, badge, table styles) are copied from `app/globals.css` and `components/{layout,ui}`. All data is fake ("Demo Transport", "Driver A", plates "CA 000-001"). Admin views only: no price or rate appears on any driver screen. The only amounts are workshop bills in `maintenance-status.html`, which is an admin view.

- **`admin-dashboard.html`** (1440px): admin dashboard with four KPI cards (trips this week, active vehicles, open maintenance, unpaid invoices), a 14-day trips-per-day bar chart, a paid vs outstanding invoices donut, a monthly vehicle-utilisation area chart, and "Recent trips" and "Vehicles due for service" tables with sortable-looking headers, zebra rows and status pills.
- **`admin-dashboard-mobile.html`** (390px): the same dashboard on a phone: sheet-menu header, 2-column KPIs, full-width charts, and the tables re-flowed as zebra card lists with sort chips.
- **`maintenance-status.html`** (1440px): vehicle list with status pills (OK green, Due soon amber, Overdue red, In workshop blue) and a progress bar toward the next service (km or days, whichever is further along), a selected-vehicle detail panel with separate km and date progress bars, and a workshop bills table.
- **`animations.html`**: demo of the proposed motion: card fade/slide-in (250ms ease-out, 60ms stagger), KPI count-up (600ms), chart draw-in (bars 600ms, line 800ms), card hover lift (150ms), and an Overdue pill pulse (2s). Every effect is inside `prefers-reduced-motion: no-preference` and is off otherwise. Each has a timing caption.

## Proposed components and libraries for the real build

Already in `package.json` and reused as-is: Tailwind 4 + `tw-animate-css` (fade/slide utilities, matching the existing `PageFadeIn`), shadcn-style `Card`, `Badge`, `Table`, `Skeleton`, `Sheet` (mobile menu), `@tanstack/react-table` (sortable headers), `lucide-react` (icons), `dayjs` (dates), `class-variance-authority` (a status-pill variant map for OK / Due soon / Overdue / In workshop, extending `badgeVariants`). Hover lift, count-up and the pill pulse need only CSS plus a small `useCountUp` hook (no library), gated by `motion-safe:` / `motion-reduce:` as elsewhere in the app.

**New dependency to flag: a charting library** (none is installed today). Recommendation: `recharts` for the bar, donut and area charts (React-native, SSR-safe in client components, built-in draw-in animation that can be disabled with `isAnimationActive={false}` under reduced motion). Alternative: hand-rolled inline SVG as in these mockups (zero dependency, more code to maintain). This needs an explicit decision before implementation. Nothing else new is required.

## Nav options

Three admin sidebar options for the full org-admin v2 menu (Overview: Dashboard; People: Users, Drivers, Passengers; Fleet: Vehicles, Compliance, Fuel, Maintenance; Places: Companies; Planning: Trips; Ops: Staff transport; Finance: Invoices, Rate cards, Route prices, Reports; System: Membership; plus Settings). The active page in every mockup is Trips. Each option has desktop expanded, desktop collapsed and a 390px mobile drawer. Open `nav-compare.html` to see all three side by side.

- **A · Grouped sections** (`nav-sidebar-a.html`, `-a-collapsed.html`, `-a-mobile.html`): always-open labelled sections with Operations = Trips, Staff transport, Companies. Active item has a soft blue tint and a left bar. Collapsed is a 4.5rem icon rail with a tooltip; mobile is the full labelled drawer. Lowest build risk, since it extends the current sidebar.
- **B · Icon rail + flyout** (`nav-sidebar-b.html`, `-b-collapsed.html`, `-b-mobile.html`): an 80px group rail with a docked flyout of the active group's items. Collapsed shows the rail with a hover flyout open (Fleet shown). Mobile is a grouped, expandable drawer. Most content width, but single-item groups (Planning, Ops) feel thin.
- **C · Compact with pinned favourites** (`nav-sidebar-c.html`, `-c-collapsed.html`, `-c-mobile.html`): a Pinned block (Dashboard, Trips, Fuel, Invoices) above denser groups. Collapsed shows pinned icons first. The mobile drawer has pinned tiles on top. Needs a small "edit pins" UX and storage (per user, e.g. localStorage first).
- **Driver bottom bar** (`nav-driver-bar.html`, 390px): same six tabs (Today, Log, Mine, Week, Fuel, Profile). The active tab gets a soft Go Blue pill behind the icon with a blue icon and label. The page shows every tab's active state. No prices, rates or amounts on the driver screen.

Build notes: all three reuse the existing `Sheet` (mobile drawer), `ScrollArea`, `Tooltip` and `lucide-react` icons, and the `MAIN_NAV` / `NAV_GROUPS` data in `lib/navigation.ts` (A needs a regrouping of Trips, Staff transport and Companies; C needs a pinned-ids preference). No new dependency for any option.

## Final nav (B, navy)

Chosen direction: Option B (icon rail + flyout) in a navy-rail colour scheme. Open `nav-final-compare.html` to see all four states together; each state is also its own file.

- **`nav-final-expanded.html`** (1440×900): 76px navy rail plus a pinned, white 232px "All pages" panel (logo + "Ops" wordmark, unpin button, filter, every group and page, Settings in the footer). The panel scrolls on its own; the active page (Trips) has a soft blue background, blue ink text and a 3px left bar. The active section (Operations) is a Go Blue rounded square on the rail.
- **`nav-final-collapsed.html`** (1440×900): rail only, with the Operations flyout open (Trips, Staff transport, Companies) and a tooltip shown on Settings. Tooltips appear on hover and keyboard focus.
- **`nav-final-mobile.html`** (390×844): two-pane drawer, a 72px navy rail on the left and the page list under "All pages" on the right, with Settings pinned at the bottom and a close button top right.
- **`nav-final-driver.html`** (390×844): driver Today screen with a floating navy dock (six tabs: Today, Log, Mine, Week, Fuel, Profile; active tab is a Go Blue rounded rectangle; amber unread badge on Mine). No prices, rates or amounts on driver screens.
- **`nav-final-compare.html`**: the four above side by side via iframes, plus design notes and colour tokens.

Sections: Overview (Dashboard), People (Users, Drivers, Passengers), Fleet (Vehicles, Compliance, Fuel, Maintenance), **Operations** (Trips, Staff transport, Companies; merges Planning, Ops and Places, which fixes the thin single-item flyouts), Finance (Invoices, Rate cards, Route prices, Reports), System (Membership), Settings at the bottom. **Overview and System have one page each, so their rail buttons link straight to that page with no flyout** (the tooltip says "opens page"). Amber dots mark sections with items needing attention (Trips: 2 delayed, Maintenance: 2 overdue, Invoices: 3 unpaid).

Rules baked into the mockups, for the real build: Geist only (no serif, including headings and numbers); every tap target at least 44px; focus ring is 2px, white on navy and Go Blue on white, `:focus-visible` only; transitions 150ms ease-out; no looping animation (no pulsing badges); `@media (prefers-reduced-motion: reduce)` zeroes all animation and transition durations. Colour tokens (`--go-*`) are in each file's `:root`. The rail needs about 520px of viewport height to show all buttons without scrolling. No new dependency: reuse `Sheet` for the drawer, `Tooltip`, `lucide-react` and `MAIN_NAV` in `lib/navigation.ts` (regroup Planning, Ops and Places into Operations).
