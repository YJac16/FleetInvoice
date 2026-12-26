import { describe, expect, it } from "vitest";

import { ALERT_TYPES, resolveChannels } from "@/features/notifications/lib/alert-types";

describe("resolveChannels: phone (push)", () => {
  it("is off by default and leaves in-app/email defaults unchanged", () => {
    expect(resolveChannels("trip_assigned", [], [])).toEqual({ inApp: true, email: false, push: false, source: "app" });
  });
  it("uses the org default when the user has no override", () => {
    const org = [{ alert_type: "trip_assigned", in_app: true, email: false, push: true }];
    expect(resolveChannels("trip_assigned", [], org)).toMatchObject({ push: true, source: "org" });
  });
  it("user override wins over the org default, in both directions", () => {
    const org = [{ alert_type: "trip_assigned", in_app: true, email: false, push: true }];
    expect(resolveChannels("trip_assigned", [{ alert_type: "trip_assigned", in_app: true, email: false, push: false }], org).push).toBe(false);
    expect(resolveChannels("trip_assigned", [{ alert_type: "trip_assigned", in_app: false, email: true, push: true }], []).push).toBe(true);
  });
  it("a user row without a push value (older rows) falls through to the org default, then off", () => {
    const user = [{ alert_type: "trip_assigned", in_app: false, email: true }];
    expect(resolveChannels("trip_assigned", user, [{ alert_type: "trip_assigned", in_app: true, email: false, push: true }])).toMatchObject({ inApp: false, email: true, push: true, source: "user" });
    expect(resolveChannels("trip_assigned", [{ ...user[0], push: null }], []).push).toBe(false);
  });
  it("only affects the type it names", () => {
    const user = [{ alert_type: "trip_assigned", in_app: true, email: false, push: true }];
    expect(resolveChannels("trip_changed", user, []).push).toBe(false);
  });
  it("catalogue ids stay unique", () => {
    expect(new Set(ALERT_TYPES.map((t) => t.id)).size).toBe(ALERT_TYPES.length);
  });
});
