"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useState } from "react";

import { BusyButton } from "@/components/ui/busy-button";
import { Switch } from "@/components/ui/switch";
import {
  cardDef,
  moveCard,
  splitShownHidden,
  type CardId,
  type DashboardRole,
} from "@/features/dashboard/lib/card-catalogue";

/**
 * Shown / Hidden list for one role: switch, Up and Down (44x44, no drag
 * library). `initial` is the current ordered list; it re-syncs when it changes
 * (after a save, reset or role change). Only cards in `allowed` are offered.
 */
export function DashboardCardPicker({
  role,
  initial,
  allowed,
  note,
  saveLabel = "Save",
  resetLabel = "Reset to default",
  onSave,
  onReset,
  pending,
  idPrefix,
}: {
  role: DashboardRole | null;
  initial: readonly string[];
  /** Cards offered (role-allowed and available to this viewer). */
  allowed?: readonly string[];
  note: string;
  saveLabel?: string;
  resetLabel?: string;
  onSave: (cards: CardId[]) => void;
  onReset: () => void;
  pending?: boolean;
  idPrefix: string;
}) {
  const offer = (ids: readonly string[]) => (allowed ? ids.filter((i) => allowed.includes(i)) : [...ids]);
  const [shown, setShown] = useState<CardId[]>(() => offer(splitShownHidden(role, initial).shown) as CardId[]);
  const key = `${role}|${initial.join(",")}|${allowed?.join(",") ?? ""}`;
  useEffect(() => {
    setShown(offer(splitShownHidden(role, initial).shown) as CardId[]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key covers role, initial and allowed
  }, [key]);

  const hidden = offer(splitShownHidden(role, shown).hidden) as CardId[];
  const title = (id: string) => cardDef(id)?.title ?? id;

  return (
    <div className="space-y-4" data-testid={`${idPrefix}-picker`}>
      <p className="text-sm text-muted-foreground" data-testid={`${idPrefix}-note`}>
        {note}
      </p>

      <section aria-labelledby={`${idPrefix}-shown`} className="space-y-2">
        <h3 id={`${idPrefix}-shown`} className="font-sans text-sm font-semibold">
          Shown
        </h3>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No cards shown.</p>
        ) : (
          <ul className="space-y-2">
            {shown.map((id, i) => (
              <li key={id} className="flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-2 sm:flex-nowrap sm:py-1" data-testid="picker-row">
                <span className="w-full min-w-0 break-words text-sm sm:w-auto sm:flex-1">{title(id)}</span>
                <div className="ml-auto flex shrink-0 items-center gap-1" data-testid="picker-controls">
                <Switch
                  aria-label={`Show ${title(id)}`}
                  checked
                  onCheckedChange={() => setShown((s) => s.filter((x) => x !== id))}
                />
                <button
                  type="button"
                  aria-label={`Move ${title(id)} up`}
                  disabled={i === 0}
                  onClick={() => setShown((s) => moveCard(s, i, -1))}
                  className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-muted disabled:opacity-40"
                >
                  <ArrowUp className="size-4" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${title(id)} down`}
                  disabled={i === shown.length - 1}
                  onClick={() => setShown((s) => moveCard(s, i, 1))}
                  className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-muted disabled:opacity-40"
                >
                  <ArrowDown className="size-4" aria-hidden />
                </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {hidden.length ? (
        <section aria-labelledby={`${idPrefix}-hidden`} className="space-y-2">
          <h3 id={`${idPrefix}-hidden`} className="font-sans text-sm font-semibold">
            Hidden
          </h3>
          <ul className="space-y-2">
            {hidden.map((id) => (
              <li key={id} className="flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-2 sm:flex-nowrap sm:py-1" data-testid="picker-row">
                <span className="w-full min-w-0 break-words text-sm text-muted-foreground sm:w-auto sm:flex-1">{title(id)}</span>
                <Switch
                  aria-label={`Show ${title(id)}`}
                  checked={false}
                  onCheckedChange={() => setShown((s) => [...s, id])}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row">
        <BusyButton type="button" className="min-h-11 w-full sm:w-auto" pending={pending} onClick={() => onSave(shown)}>
          {saveLabel}
        </BusyButton>
        <BusyButton type="button" variant="outline" className="min-h-11 w-full sm:w-auto" pending={pending} onClick={onReset}>
          {resetLabel}
        </BusyButton>
      </div>
    </div>
  );
}
