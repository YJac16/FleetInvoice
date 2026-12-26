"use client";

import { MoreHorizontal } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type RowAction = {
  key: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
};

/**
 * One clear primary action plus a "⋯" overflow menu for the secondary actions.
 * Destructive items sit last, in red. 44px touch targets on mobile.
 */
export function RowActionsMenu({
  primary,
  actions,
  label,
}: {
  primary?: { label: string; onClick: () => void } | null;
  actions: RowAction[];
  /** Accessible name of the "⋯" button, e.g. "More actions for Route A". */
  label: string;
}) {
  const normal = actions.filter((a) => !a.destructive);
  const destructive = actions.filter((a) => a.destructive);
  return (
    <div className="flex items-center justify-end gap-1.5">
      {primary ? (
        <Button type="button" variant="outline" className="min-h-11 md:min-h-8" onClick={primary.onClick}>
          {primary.label}
        </Button>
      ) : null}
      {actions.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button type="button" variant="ghost" className="size-11 md:size-8" aria-label={label} />}
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44 sm:w-auto">
            {normal.map((a) => (
              <DropdownMenuItem key={a.key} onClick={a.onSelect} className="min-h-11 md:min-h-8">
                {a.icon}
                {a.label}
              </DropdownMenuItem>
            ))}
            {normal.length && destructive.length ? <DropdownMenuSeparator /> : null}
            {destructive.map((a) => (
              <DropdownMenuItem key={a.key} variant="destructive" onClick={a.onSelect} className="min-h-11 md:min-h-8">
                {a.icon}
                {a.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
