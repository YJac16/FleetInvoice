"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import {
  AttentionDot,
  CountBadge,
  type ActiveInfo,
} from "@/components/layout/nav-parts";
import { usePreservedRangeHref } from "@/hooks/use-preserved-range-href";
import type { NavBadgeMap, NavSection } from "@/lib/nav-model";
import type { NavItem } from "@/lib/navigation";
import { cn } from "@/lib/utils";

/**
 * Slim navy icon rail shared by the collapsed desktop sidebar and the phone.
 * A multi-page section opens a compact pop-out beside its icon; a one-page
 * section is a direct link. The pop-out is a manual popover so it sits in the
 * browser top layer (the rail <nav> scrolls and would clip it).
 */

export const RAIL_BTN =
  "relative grid size-11 shrink-0 place-items-center rounded-lg text-[var(--rail-fg)] outline-none hover:bg-[var(--rail-hover)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--rail-focus)] motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none";
const RAIL_LIT =
  "bg-[var(--rail-active-bg)] text-[var(--rail-active-fg)] before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r-[3px] before:bg-[var(--rail-accent)] before:content-['']";

const HEADER_CLEARANCE = 64; // keep pop-outs below the 56px top bar (and its bell)

function useTopLayer<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current as (T & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!active || !el || typeof el.showPopover !== "function") return;
    try {
      el.showPopover();
    } catch {
      /* already open */
    }
    return () => {
      try {
        el.hidePopover?.();
      } catch {
        /* already closed or removed */
      }
    };
  }, [active]);
  return ref;
}

function SectionButton({
  section,
  active,
  badges,
  onNavigate,
}: {
  section: NavSection;
  active: ActiveInfo;
  badges?: NavBadgeMap;
  onNavigate?: () => void;
}) {
  const rangeHref = usePreservedRangeHref();
  const Icon = section.icon;
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const pointer = useRef<string>("");
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ top: number; right: number } | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const [focusFirst, setFocusFirst] = useState(false);
  // Keep the pop-out mounted for one exit animation (skipped under reduced motion and where matchMedia is absent).
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (open) {
      setLeaving(false);
      return;
    }
    const canAnimate =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!canAnimate || !rect) return;
    setLeaving(true);
    const t = window.setTimeout(() => setLeaving(false), 150);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to open changing
  }, [open]);
  const shown = (open || leaving) && rect !== null;
  const pop = useTopLayer<HTMLDivElement>(shown);

  const sectionActive = section.id === active.sectionId;
  const dotBadge = section.items.map((i) => badges?.[i.href]).find((b) => b !== undefined);
  const only = section.items.length === 1 ? section.items[0] : null;

  const openNow = useCallback(() => {
    window.clearTimeout(timer.current);
    const r = wrap.current?.getBoundingClientRect();
    if (r) setRect({ top: r.top, right: r.right });
    setTop(null);
    setOpen(true);
  }, []);
  const close = useCallback((restoreFocus = false) => {
    window.clearTimeout(timer.current);
    setOpen(false);
    setFocusFirst(false);
    if (restoreFocus) button.current?.focus();
  }, []);
  const closeSoon = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), 140);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Keep the pop-out inside the viewport once its height is known.
  useLayoutEffect(() => {
    if (!open || !rect || !pop.current) return;
    const h = pop.current.offsetHeight;
    const max = window.innerHeight - h - 8;
    setTop(Math.max(HEADER_CLEARANCE, Math.min(rect.top, max)));
  }, [open, rect, pop]);

  // Esc closes (focus back on the icon); an outside press closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(true);
      }
    };
    const onDown = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, close]);

  useEffect(() => {
    if (open && focusFirst && top !== null) {
      pop.current?.querySelector<HTMLElement>("a")?.focus();
      setFocusFirst(false);
    }
  }, [open, focusFirst, top, pop]);

  if (only) {
    const lit = active.href === only.href;
    return (
      <Link
        href={rangeHref(only.href)}
        onClick={onNavigate}
        aria-label={only.title}
        title={only.title}
        aria-current={lit ? "page" : undefined}
        className={cn(RAIL_BTN, lit && RAIL_LIT)}
      >
        <Icon className="size-5" aria-hidden />
        {dotBadge ? <AttentionDot label={dotBadge.label} /> : null}
      </Link>
    );
  }

  const onButtonKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" || e.key === " " || e.key === "ArrowRight") {
      e.preventDefault();
      openNow();
      setFocusFirst(true);
    }
  };

  const onPopKey = (e: ReactKeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const links = [...(pop.current?.querySelectorAll<HTMLElement>("a") ?? [])];
    if (!links.length) return;
    e.preventDefault();
    const i = links.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (i + 1) % links.length : (i - 1 + links.length) % links.length;
    links[next].focus();
  };

  return (
    <div
      ref={wrap}
      onPointerEnter={(e) => {
        pointer.current = e.pointerType;
        if (e.pointerType === "mouse") openNow();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") closeSoon();
      }}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && !wrap.current?.contains(next)) close();
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={section.label}
        title={section.label}
        aria-haspopup="true"
        aria-expanded={open}
        onPointerDown={(e) => {
          pointer.current = e.pointerType;
        }}
        onClick={() => {
          // Mouse: hover already opened it, a click keeps it open. Touch: tap toggles.
          if (pointer.current === "mouse") openNow();
          else if (open) close();
          else openNow();
        }}
        onKeyDown={onButtonKey}
        className={cn(RAIL_BTN, sectionActive && RAIL_LIT)}
      >
        <Icon className="size-5" aria-hidden />
        {dotBadge ? <AttentionDot label={dotBadge.label} /> : null}
      </button>

      {shown && rect ? (
        <div
          ref={pop}
          data-leaving={open ? undefined : ""}
          popover="manual"
          role="group"
          aria-label={`${section.label} pages`}
          data-popout=""
          onKeyDown={onPopKey}
          style={{
            left: rect.right + 8,
            top: top ?? Math.max(HEADER_CLEARANCE, rect.top),
            right: "auto",
            bottom: "auto",
            margin: 0,
            display: "block",
            visibility: top === null ? "hidden" : "visible",
            maxWidth: `calc(100vw - ${rect.right + 16}px)`,
            maxHeight: "calc(100dvh - 72px)",
          }}
          className="go-menu fixed inset-auto z-[80] m-0 min-w-[200px] overflow-y-auto rounded-xl border border-[#d5dde6] bg-white p-1.5 font-sans text-[#0b1f3b] shadow-[0_12px_32px_-10px_rgba(11,31,59,.4)] dark:border-white/10 dark:bg-[#12294a] dark:text-white"
        >
          <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium tracking-wide text-[#5a6b82] uppercase dark:text-[#9fb3cc]">
            {section.label}
          </p>
          {section.items.map((item) => (
            <PopRow
              key={item.href}
              item={item}
              current={active.href === item.href}
              badges={badges}
              onNavigate={() => {
                close();
                onNavigate?.();
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function PopRow({
  item,
  current,
  badges,
  onNavigate,
}: {
  item: NavItem;
  current: boolean;
  badges?: NavBadgeMap;
  onNavigate: () => void;
}) {
  const rangeHref = usePreservedRangeHref();
  const Icon = item.icon;
  const badge = badges?.[item.href];
  return (
    <Link
      href={rangeHref(item.href)}
      onClick={onNavigate}
      aria-current={current ? "page" : undefined}
      className={cn(
        "relative flex h-11 items-center gap-2.5 rounded-lg px-2.5 text-sm outline-none motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none",
        "focus-visible:ring-2 focus-visible:ring-[#006dff] focus-visible:ring-inset",
        current
          ? "bg-[#e6f0ff] font-medium text-[#0050c8] before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r-[3px] before:bg-[#006dff] before:content-[''] dark:bg-[rgba(0,109,255,.28)] dark:text-white"
          : "hover:bg-[#f1f5f9] dark:hover:bg-white/10"
      )}
    >
      <Icon className="size-[18px] shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{item.title}</span>
      {badge ? <CountBadge badge={badge} /> : null}
    </Link>
  );
}

/** Section icons (scrolls inside its own area) + nothing else; callers add header/footer. */
export function RailSections({
  sections,
  active,
  badges,
  onNavigate,
}: {
  sections: readonly NavSection[];
  active: ActiveInfo;
  badges?: NavBadgeMap;
  onNavigate?: () => void;
}) {
  return (
    <>
      {sections.map((s) => (
        <SectionButton key={s.id} section={s} active={active} badges={badges} onNavigate={onNavigate} />
      ))}
    </>
  );
}

export function RailSettingsLink({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: ActiveInfo;
  onNavigate?: () => void;
}) {
  const rangeHref = usePreservedRangeHref();
  const lit = active.href === item.href;
  return (
    <Link
      href={rangeHref(item.href)}
      onClick={onNavigate}
      aria-label={item.title}
      title={item.title}
      aria-current={lit ? "page" : undefined}
      className={cn(RAIL_BTN, lit && RAIL_LIT)}
    >
      <item.icon className="size-5" aria-hidden />
    </Link>
  );
}

