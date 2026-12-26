"use client";

import { SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

/** "Filters" with no active filters, "Filters (n)" with n active. */
export function filtersLabel(activeCount: number): string {
  return activeCount > 0 ? `Filters (${activeCount})` : "Filters";
}

/**
 * Below 768px only a compact "Filters (n)" button shows; the secondary filters
 * (status, company, vehicle, dates...) live in a bottom sheet with Reset and
 * Done. From 768px up the filters render inline, exactly as before.
 *
 * `trigger` renders only the button, `sheet` is the same component used as one
 * piece so a page can place the button beside its search box.
 */
export function MobileFilters({
  activeCount,
  onReset,
  children,
  className,
  triggerClassName,
}: {
  activeCount: number;
  onReset: () => void;
  children: ReactNode;
  /** Wrapper classes for the inline (desktop) filters. */
  className?: string;
  /** Extra classes for the mobile trigger (e.g. to sit beside the search box). */
  triggerClassName?: string;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);

  if (!isMobile) return <div className={className}>{children}</div>;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button
            type="button"
            variant="outline"
            className={cn("min-h-11 shrink-0 px-3", activeCount > 0 && "border-primary/60", triggerClassName)}
            data-testid="mobile-filters-trigger"
          />
        }
      >
        <SlidersHorizontal className="size-4" aria-hidden />
        {filtersLabel(activeCount)}
      </SheetTrigger>
      <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-2xl" data-testid="mobile-filters-sheet">
        <SheetHeader className="border-b">
          <SheetTitle>{filtersLabel(activeCount)}</SheetTitle>
          <SheetDescription>Narrow the list. Changes apply straight away.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">{children}</div>
        <SheetFooter className="grid grid-cols-2 gap-3 border-t pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
          <Button type="button" variant="outline" className="min-h-11" disabled={activeCount === 0} onClick={onReset}>
            Reset
          </Button>
          <SheetClose render={<Button type="button" className="min-h-11" />}>Done</SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
