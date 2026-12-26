"use client";

import { useSyncExternalStore, type ReactNode } from "react";

import { GoOpsLoader } from "@/components/brand/goops-loader";
import { cn } from "@/lib/utils";

/**
 * Tiny shared store: true from the moment an internal link is clicked until
 * the target route commits (or the fallback timeout / popstate clears it).
 * RouteProgressBar owns it; the content area reads it. One source of truth,
 * so the top bar and the content transition can never disagree.
 */
let pending = false;
const listeners = new Set<() => void>();

export function setNavigationPending(next: boolean) {
  if (pending === next) return;
  pending = next;
  listeners.forEach((l) => l());
}

export function getNavigationPending() {
  return pending;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useNavigationPending(): boolean {
  return useSyncExternalStore(subscribe, () => pending, () => false);
}

/**
 * Wraps <main> content (outside the per-route key, so it does not remount):
 * dims the outgoing page slightly and shows a compact GoOps pill straight away.
 * The live region is always mounted so assistive tech announces the change.
 */
export function NavigationPendingRegion({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const isPending = useNavigationPending();
  return (
    <div
      className={cn("relative", className)}
      aria-busy={isPending || undefined}
      data-nav-pending={isPending ? "true" : undefined}
    >
      <div
        className={cn(
          "motion-safe:transition-opacity motion-safe:duration-150 motion-reduce:transition-none",
          isPending && "opacity-60"
        )}
      >
        {children}
      </div>
      <div role="status" aria-live="polite" className="pointer-events-none">
        {isPending ? (
          <div
            className="absolute inset-x-0 top-4 z-10 flex justify-center motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
            data-testid="nav-pending-pill"
          >
            <span className="inline-flex min-h-9 items-center gap-2 rounded-full border border-[#006dff]/30 bg-background px-3.5 text-sm font-medium text-foreground shadow-md ring-1 ring-[#006dff]/10">
              <GoOpsLoader size="xs" decorative />
              <span>Loading…</span>
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
