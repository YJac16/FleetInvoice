"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";

/**
 * Smooth ~200ms colour change when the theme is switched. The `theme-anim`
 * class (see globals.css) exists only for a moment after a change, never on the
 * first paint, and is skipped under reduced motion.
 */
export function ThemeTransition() {
  const { resolvedTheme } = useTheme();
  const previous = useRef<string | undefined>(undefined);

  useEffect(() => {
    const before = previous.current;
    previous.current = resolvedTheme;
    if (before === undefined || before === resolvedTheme) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    root.classList.add("theme-anim");
    const t = window.setTimeout(() => root.classList.remove("theme-anim"), 260);
    return () => window.clearTimeout(t);
  }, [resolvedTheme]);

  return null;
}
