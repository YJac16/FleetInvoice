"use client";

import { LogOut, Menu, Moon, Server, Sun } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import { Suspense, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PLATFORM_TABS, parsePlatformTab, platformTabHref } from "@/features/platform/lib/tabs";
import { signOut } from "@/services/auth.service";
import { cn } from "@/lib/utils";
import { getErrorMessage } from "@/utils/errors";

/** The only navigation on /platform: four sections, no client-organisation items, no way back into the client app. */
function PlatformNav({ onNavigate }: { onNavigate?: () => void }) {
  const params = useSearchParams();
  const active = parsePlatformTab(params.get("tab"));
  return (
    <nav aria-label="GoOps Developer Hub" className="flex flex-col gap-1">
      {PLATFORM_TABS.map((t) => (
        <Link
          key={t.id}
          href={platformTabHref(t.id)}
          onClick={onNavigate}
          aria-current={active === t.id ? "page" : undefined}
          className={cn(
            "flex h-10 items-center rounded-lg px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--rail-focus)]",
            active === t.id
              ? "bg-[var(--rail-active-bg)] font-medium text-[var(--rail-active-fg)]"
              : "text-[var(--rail-fg)] hover:bg-[var(--rail-hover)]"
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

function AccountMenu({ email }: { email: string | null }) {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";

  async function out() {
    try {
      await signOut();
      router.replace("/platform/login");
      router.refresh();
    } catch (e) {
      toast.error(getErrorMessage(e, "Unable to sign out"));
    }
  }

  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon" aria-label="Toggle theme" onClick={() => setTheme(dark ? "light" : "dark")}>
        {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Account menu" />}>
          <LogOut className="size-4" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuLabel className="text-xs font-normal break-all text-muted-foreground">{email ?? "Signed in"}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => void out()}>
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function PlatformShell({ email, children }: { email: string | null; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-platform-shell className="flex min-h-screen overflow-x-clip bg-background">
      <aside className="hidden w-56 shrink-0 flex-col gap-4 border-r border-[var(--rail-border)] bg-[var(--rail-bg)] p-3 md:flex">
        <div className="flex items-center gap-2 px-3 pt-2 text-sm font-semibold text-[var(--rail-logo-fg)]">
          <Server className="size-4" aria-hidden /> Developer Hub
        </div>
        <Suspense fallback={null}>
          <PlatformNav />
        </Suspense>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 min-w-0 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur md:px-6">
          <Button variant="ghost" size="icon" className="size-11 md:hidden" aria-label="Open menu" onClick={() => setOpen(true)}>
            <Menu className="size-5" aria-hidden />
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold sm:text-base">GoOps Developer Hub</h1>
          <AccountMenu email={email} />
        </header>
        <main className="min-w-0 flex-1 px-4 py-8 md:px-8">{children}</main>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="bg-[var(--rail-bg)] p-3 text-[var(--rail-fg)]">
          <SheetHeader className="p-0 px-3 pt-2">
            <SheetTitle>GoOps Developer Hub</SheetTitle>
            <SheetDescription className="sr-only">Platform sections</SheetDescription>
          </SheetHeader>
          <Suspense fallback={null}>
            <PlatformNav onNavigate={() => setOpen(false)} />
          </Suspense>
        </SheetContent>
      </Sheet>
    </div>
  );
}
