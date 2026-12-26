import { describe, expect, it } from "vitest";

import { IOS_HOME_SCREEN_HINT, deviceLabelFromUserAgent, formatDeviceDate, pushSupport, type PushEnv } from "@/lib/push/support";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
const base: PushEnv = {
  userAgent: ANDROID,
  standalone: false,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  permission: "default",
};

describe("pushSupport", () => {
  it("asks iPhone users outside the Home Screen to install first", () => {
    expect(pushSupport({ ...base, userAgent: IPHONE, hasPushManager: false })).toBe("needs-home-screen");
    expect(IOS_HOME_SCREEN_HINT).toBe(
      "On iPhone, add GoOps to your Home Screen first: Share > Add to Home Screen, then open GoOps from the icon."
    );
  });
  it("treats iPadOS (touch Mac) like iOS", () => {
    expect(pushSupport({ ...base, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 5 })).toBe("needs-home-screen");
    expect(pushSupport({ ...base, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 0 })).toBe("ready");
  });
  it("is ready on iPhone once opened from the Home Screen", () => {
    expect(pushSupport({ ...base, userAgent: IPHONE, standalone: true })).toBe("ready");
  });
  it("reports denied and unsupported", () => {
    expect(pushSupport({ ...base, permission: "denied" })).toBe("denied");
    expect(pushSupport({ ...base, hasPushManager: false })).toBe("unsupported");
  });
  it("labels devices and formats dates DD/MM/YYYY", () => {
    expect(deviceLabelFromUserAgent(IPHONE)).toBe("iPhone");
    expect(deviceLabelFromUserAgent(ANDROID)).toBe("Android phone");
    expect(formatDeviceDate(new Date(2026, 11, 5, 12).toISOString())).toBe("05/12/2026");
  });
});
