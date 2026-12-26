import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/middleware", () => ({ updateSession: vi.fn() }));
vi.mock("../../lib/supabase/middleware", () => ({ updateSession: vi.fn() }));

import { config } from "../../middleware";

const re = new RegExp(`^${config.matcher[0]}$`);

describe("middleware matcher", () => {
  it("lets /sw.js through without a session", () => {
    expect(re.test("/sw.js")).toBe(false);
  });
  it("still skips the manifest and images", () => {
    expect(re.test("/manifest.webmanifest")).toBe(false);
    expect(re.test("/icon-192.png")).toBe(false);
  });
  it("still guards pages and the push API, and does not exempt look-alikes", () => {
    for (const p of ["/dashboard", "/api/push/devices", "/sw.json", "/app/sw.js", "/other-sw.js"]) {
      expect(re.test(p), p).toBe(true);
    }
  });
});
