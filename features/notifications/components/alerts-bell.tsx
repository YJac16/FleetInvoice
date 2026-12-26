"use client";

import { Popover } from "@base-ui/react/popover";
import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useAlerts } from "@/features/notifications/hooks/use-alerts";
import type { Alert, AlertSeverity } from "@/features/notifications/lib/alerts";
import { cn } from "@/lib/utils";

const GROUPS: { severity: AlertSeverity; label: string }[] = [
  { severity: "overdue", label: "Overdue and expired" },
  { severity: "soon", label: "Due soon" },
  { severity: "recent", label: "Recent changes" },
];

const TAG_CLASS: Record<AlertSeverity, string> = {
  overdue: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200",
  soon: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
  recent: "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200",
};

function useIsDesktop() {
  const [desktop, setDesktop] = useState(true);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);
  return desktop;
}

export function AlertsList({
  alerts,
  isUnread,
  onOpen,
  onMarkAll,
  unread,
  loading,
}: {
  alerts: Alert[];
  isUnread: (a: Alert) => boolean;
  onOpen: (a: Alert) => void;
  onMarkAll: () => void;
  unread: number;
  loading: boolean;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col font-sans">
      <div className="flex items-center justify-between px-4 pb-2">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {unread > 0 ? `${unread} unread` : "No unread"}
        </p>
        <button
          type="button"
          onClick={onMarkAll}
          disabled={unread === 0}
          className="rounded px-1.5 py-1 text-xs font-medium text-[#0050c8] hover:underline disabled:opacity-40 dark:text-[#7db0ff]"
        >
          Mark all read
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {alerts.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">
            {loading ? "Loading alerts..." : "You're all caught up."}
          </p>
        ) : (
          GROUPS.map(({ severity, label }) => {
            const items = alerts.filter((a) => a.severity === severity);
            if (items.length === 0) return null;
            return (
              <section key={severity} aria-label={label} className="mb-2">
                <h3 className="px-2 pt-2 pb-1 font-sans text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                  {label}
                </h3>
                <ul>
                  {items.map((a) => {
                    const unreadItem = isUnread(a);
                    return (
                      <li key={a.key}>
                        <Link
                          href={a.href}
                          onClick={() => onOpen(a)}
                          className={cn(
                            "flex min-h-11 gap-2.5 rounded-lg px-2 py-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                            unreadItem && "bg-primary/5"
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "mt-1.5 size-2 shrink-0 rounded-full",
                              unreadItem ? "bg-[#006dff]" : "bg-transparent"
                            )}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-start justify-between gap-2">
                              <span className={cn("break-words", unreadItem && "font-medium")}>{a.title}</span>
                              <span
                                className={cn(
                                  "shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium",
                                  TAG_CLASS[a.severity]
                                )}
                              >
                                {a.tag}
                              </span>
                            </span>
                            <span className="mt-0.5 block break-words text-xs text-muted-foreground">
                              {a.body}
                            </span>
                            {unreadItem ? <span className="sr-only">Unread</span> : null}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

export function AlertsBell({ tone = "admin" }: { tone?: "admin" | "driver" }) {
  const { alerts, unread, isUnread, markRead, markAllRead, loading } = useAlerts();
  const desktop = useIsDesktop();
  const [open, setOpen] = useState(false);

  const trigger = (
    <Button
      variant="ghost"
      size={tone === "driver" ? undefined : "icon"}
      className={cn("relative", tone === "driver" && "size-11 shrink-0 text-muted-foreground")}
      aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
    >
      <Bell className={tone === "driver" ? "size-5" : "size-4"} />
      {unread > 0 ? (
        <span
          aria-hidden
          className="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-destructive text-[10px] font-bold text-white dark:bg-[#dc2626]"
        >
          {unread > 9 ? "9+" : unread}
        </span>
      ) : null}
    </Button>
  );

  const list = (
    <AlertsList
      alerts={alerts}
      isUnread={isUnread}
      unread={unread}
      loading={loading}
      onMarkAll={markAllRead}
      onOpen={(a) => {
        markRead([a]);
        setOpen(false);
      }}
    />
  );

  if (!desktop) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger render={trigger} />
        <SheetContent side="right" className="w-full max-w-sm bg-background text-foreground">
          <SheetHeader>
            <SheetTitle className="font-sans">Notifications</SheetTitle>
          </SheetHeader>
          {list}
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={8} className="z-50">
          <Popover.Popup
            aria-label="Notifications"
            className="flex max-h-[min(32rem,calc(100dvh-5rem))] w-[22rem] max-w-[calc(100vw-1rem)] origin-(--transform-origin) flex-col rounded-xl border bg-popover py-3 text-popover-foreground shadow-lg outline-none transition-[opacity,transform] duration-150 ease-out data-starting-style:scale-[0.96] data-starting-style:opacity-0 data-ending-style:scale-[0.96] data-ending-style:opacity-0 data-ending-style:ease-in motion-reduce:transition-none"
          >
            <Popover.Title className="px-4 pb-1 font-sans text-sm font-semibold">Notifications</Popover.Title>
            {list}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
