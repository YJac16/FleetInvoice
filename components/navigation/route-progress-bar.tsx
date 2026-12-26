"use client";

import { useIsFetching } from "@tanstack/react-query";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  setNavigationPending,
  useNavigationPending,
} from "@/components/navigation/navigation-pending";
import { PRIMARY_ROUTE_QUERY_META } from "@/lib/react-query/primary-route-meta";
import { cn } from "@/lib/utils";

const SETTLE_DEBOUNCE_MS = 120;
const MAX_SESSION_MS = 15_000;
const NO_PRIMARY_GRACE_MS = 500;
/** A click that never produces a route change (cancelled, blocked, error) clears after this. */
export const NAV_FALLBACK_MS = 10_000;
const FINISH_MS = 240;
const FADE_MS = 320;

/**
 * Decides whether a click on (or inside) an anchor starts an in-app navigation.
 * Pure so it can be tested without a router.
 */
export function shouldStartNavigation(event: MouseEvent, current: Location): boolean {
  if (event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const target = event.target as Element | null;
  const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!anchor) return false;
  if (anchor.hasAttribute("download")) return false;
  const t = anchor.getAttribute("target");
  if (t && t !== "_self") return false;
  const raw = anchor.getAttribute("href") ?? "";
  if (raw === "" || raw.startsWith("#")) return false;
  let url: URL;
  try {
    url = new URL(anchor.href, current.href);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.origin !== current.origin) return false;
  if (url.pathname === current.pathname && url.search === current.search) return false;
  return true;
}

/**
 * The single top progress bar. It starts on the click itself (not when the
 * route finally changes), trickles while loading, completes when the route
 * (and its primary queries) settle, and always clears: a fallback timer and
 * popstate handler make a stuck bar impossible.
 */
export function RouteProgressBar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams.toString()}`;
  const navPending = useNavigationPending();

  const bootstrappedRef = useRef(false);
  const prevRouteKeyRef = useRef(routeKey);
  const awaitingPrimaryRef = useRef(false);
  const sessionStartedAtRef = useRef(0);
  const [sessionActive, setSessionActive] = useState(false);
  const [progress, setProgress] = useState(0);
  const trickleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const primaryFetching =
    useIsFetching({
      predicate: (query) => query.meta?.[PRIMARY_ROUTE_QUERY_META] === true,
    }) > 0;

  const clearEndTimers = useCallback(() => {
    endTimersRef.current.forEach(clearTimeout);
    endTimersRef.current = [];
  }, []);

  const clearFallback = useCallback(() => {
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  /** 100%, fade out, then reset the width while invisible. */
  const complete = useCallback(() => {
    clearEndTimers();
    setProgress(100);
    endTimersRef.current.push(
      setTimeout(() => setSessionActive(false), FINISH_MS),
      setTimeout(() => setProgress(0), FINISH_MS + FADE_MS)
    );
  }, [clearEndTimers]);

  const begin = useCallback(() => {
    clearEndTimers();
    awaitingPrimaryRef.current = true;
    sessionStartedAtRef.current = Date.now();
    setSessionActive(true);
    setProgress((p) => (p < 12 || p === 100 ? 12 : p));
  }, [clearEndTimers]);

  // Start on click, before the route changes.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!shouldStartNavigation(e, window.location)) return;
      begin();
      setNavigationPending(true);
      clearFallback();
      fallbackTimerRef.current = setTimeout(() => {
        fallbackTimerRef.current = null;
        setNavigationPending(false);
        complete();
      }, NAV_FALLBACK_MS);
    };
    // Bubble phase on document: after React / Next Link handlers have run.
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [begin, clearFallback, complete]);

  // Back / forward: whatever was pending is superseded; the route change restarts a session.
  useEffect(() => {
    const onPop = () => {
      clearFallback();
      setNavigationPending(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [clearFallback]);

  useEffect(
    () => () => {
      clearFallback();
      clearEndTimers();
      setNavigationPending(false);
    },
    [clearFallback, clearEndTimers]
  );

  // The target route committed: stop "pending", keep the bar until its data settles.
  useEffect(() => {
    if (!bootstrappedRef.current) {
      bootstrappedRef.current = true;
      prevRouteKeyRef.current = routeKey;
      return;
    }
    if (routeKey === prevRouteKeyRef.current) return;
    prevRouteKeyRef.current = routeKey;
    clearFallback();
    setNavigationPending(false);
    begin();
  }, [routeKey, begin, clearFallback]);

  useEffect(() => {
    if (primaryFetching) awaitingPrimaryRef.current = false;
  }, [primaryFetching]);

  const running = sessionActive || primaryFetching;

  useEffect(() => {
    if (!running) {
      if (trickleTimerRef.current) {
        clearInterval(trickleTimerRef.current);
        trickleTimerRef.current = null;
      }
      return;
    }
    if (trickleTimerRef.current) return;
    trickleTimerRef.current = setInterval(() => {
      setProgress((p) => (p >= 92 ? p : Math.min(92, p + 1.5 + Math.random() * 2)));
    }, 160);
    return () => {
      if (trickleTimerRef.current) {
        clearInterval(trickleTimerRef.current);
        trickleTimerRef.current = null;
      }
    };
  }, [running]);

  useEffect(() => {
    if (!sessionActive) return;
    // Waiting for the route to commit: only the click fallback may end this.
    if (navPending) return;

    const elapsed = Date.now() - sessionStartedAtRef.current;
    if (elapsed >= MAX_SESSION_MS) {
      complete();
      return;
    }
    if (primaryFetching) return;

    // Give a primary query time to start (grace), then settle briefly and finish.
    const graceLeft = awaitingPrimaryRef.current ? Math.max(0, NO_PRIMARY_GRACE_MS - elapsed) : 0;
    const timeout = window.setTimeout(() => {
      if (primaryFetching) return;
      complete();
    }, graceLeft + SETTLE_DEBOUNCE_MS);
    return () => window.clearTimeout(timeout);
  }, [sessionActive, primaryFetching, routeKey, navPending, complete]);

  // Hard cap for the post-commit phase too (the effect above only re-runs on changes).
  useEffect(() => {
    if (!sessionActive || navPending) return;
    const t = window.setTimeout(complete, MAX_SESSION_MS);
    return () => window.clearTimeout(t);
  }, [sessionActive, navPending, routeKey, complete]);

  return (
    <div
      data-testid="route-progress"
      data-active={running ? "true" : "false"}
      className={cn(
        "pointer-events-none fixed inset-x-0 top-0 z-[200] h-[3px] overflow-hidden print:hidden",
        "motion-safe:transition-opacity motion-safe:duration-300 motion-reduce:transition-none",
        running ? "opacity-100" : "opacity-0"
      )}
      aria-hidden
    >
      <div
        data-testid="route-progress-fill"
        className="h-full origin-left bg-[#006dff] shadow-[0_0_8px_rgba(0,109,255,0.7),0_0_2px_rgba(0,109,255,0.9)] motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out motion-reduce:transition-none"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}
