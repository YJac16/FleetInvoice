"use client";

import {
  createContext,
  useContext,
  useTransition,
  type ReactNode,
} from "react";

import { GoOpsLoader } from "@/components/brand/goops-loader";
import { cn } from "@/lib/utils";

/**
 * Pending UI for controls that change server-rendered results through the
 * URL (search params) or router.refresh(). Wrap the navigation in `run()`
 * (a React transition) so `pending` flips the moment the user chooses, not
 * when the new data has already arrived. <PendingRegion> shows the GoOps
 * loader over the results while pending.
 */
type Value = { pending: boolean; run: (fn: () => void) => void };
const Ctx = createContext<Value | null>(null);

export function PendingProvider({ children }: { children: ReactNode }) {
  const [pending, start] = useTransition();
  return <Ctx.Provider value={{ pending, run: (fn) => start(fn) }}>{children}</Ctx.Provider>;
}

/** Inside a PendingProvider this shares its state; outside, it is local to the caller. */
export function usePendingNavigation(): Value {
  const shared = useContext(Ctx);
  const [pending, start] = useTransition();
  return shared ?? { pending, run: (fn) => start(fn) };
}

export function PendingRegion({
  children,
  className,
  label = "Updating results",
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  const { pending } = usePendingNavigation();
  return (
    <div aria-busy={pending} data-pending={pending ? "true" : undefined} className={cn("relative", className)}>
      <div
        className={cn(
          "motion-safe:transition-opacity motion-safe:duration-150 motion-reduce:transition-none",
          pending && "pointer-events-none opacity-40"
        )}
        aria-hidden={pending || undefined}
      >
        {children}
      </div>
      {pending ? (
        <div className="absolute inset-x-0 top-6 flex justify-center" data-testid="pending-loader">
          <GoOpsLoader size="md" label={label} />
        </div>
      ) : null}
    </div>
  );
}
