"use client";

import { useEffect } from "react";

export { GoOpsSplash } from "@/components/brand/goops-splash";

/**
 * Removes the inline start-up splash once the first page has hydrated (next animation frame).
 * Never waits for data: page skeletons take over from here.
 */
export function StartupSplash() {
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      document.documentElement.dataset.goopsReady = "1";
    });
    return () => cancelAnimationFrame(id);
  }, []);
  return null;
}
