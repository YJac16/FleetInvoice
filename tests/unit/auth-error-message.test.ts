import { describe, expect, it, vi } from "vitest";

import { SESSION_CALL_TIMEOUT_MS, SessionTimeoutError, withTimeout } from "@/lib/auth/with-timeout";
import { getAuthErrorMessage, getErrorMessage, SIGN_IN_SLOW_MESSAGE } from "@/utils/errors";

describe("getAuthErrorMessage", () => {
  it("maps 504, 5xx, timeouts and empty or {} messages to the friendly text", () => {
    expect(getAuthErrorMessage({ status: 504, message: "request_timeout" })).toBe(SIGN_IN_SLOW_MESSAGE);
    expect(getAuthErrorMessage({ status: 500, message: "error finding user" })).toBe(SIGN_IN_SLOW_MESSAGE);
    expect(getAuthErrorMessage({ name: "AuthRetryableFetchError", message: "{}" })).toBe(SIGN_IN_SLOW_MESSAGE);
    expect(getAuthErrorMessage(new Error("{}"))).toBe(SIGN_IN_SLOW_MESSAGE);
    expect(getAuthErrorMessage(new Error(""))).toBe(SIGN_IN_SLOW_MESSAGE);
    expect(getAuthErrorMessage({})).toBe(SIGN_IN_SLOW_MESSAGE);
    expect(SIGN_IN_SLOW_MESSAGE).toBe("Sign-in is taking too long. Please try again in a minute.");
  });
  it("keeps real credential errors", () => {
    expect(getAuthErrorMessage({ status: 400, message: "Invalid login credentials" })).toBe("Invalid login credentials");
  });
  it("getErrorMessage never returns {}", () => {
    expect(getErrorMessage(new Error("{}"), "x")).toBe("x");
  });
});

describe("withTimeout", () => {
  it("rejects with SessionTimeoutError after the limit, resolves fast work", async () => {
    vi.useFakeTimers();
    const slow = withTimeout(new Promise(() => {}), "profile");
    const assertion = expect(slow).rejects.toBeInstanceOf(SessionTimeoutError);
    await vi.advanceTimersByTimeAsync(SESSION_CALL_TIMEOUT_MS + 10);
    await assertion;
    vi.useRealTimers();
    await expect(withTimeout(Promise.resolve(5), "x")).resolves.toBe(5);
  });
});
