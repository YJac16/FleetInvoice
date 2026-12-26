export const SIGN_IN_SLOW_MESSAGE = "Sign-in is taking too long. Please try again in a minute.";

function errorStatus(error: unknown): number {
  if (typeof error === "object" && error !== null && "status" in error) {
    const s = Number((error as { status: unknown }).status);
    return Number.isFinite(s) ? s : 0;
  }
  return 0;
}

/**
 * Friendly text for sign-in failures: 5xx, 504, timeouts, retryable fetch errors and empty or
 * "{}" messages become one clear sentence. Real credential errors keep their own message.
 */
export function getAuthErrorMessage(error: unknown, fallback = "Unable to sign in"): string {
  const raw = getErrorMessage(error, "").trim();
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  if (
    errorStatus(error) >= 500 ||
    name === "AuthRetryableFetchError" ||
    /timeout|timed out|request_timeout|failed to fetch|gateway/i.test(raw) ||
    raw === "" ||
    raw === "{}" ||
    raw === "[object Object]"
  ) {
    return SIGN_IN_SLOW_MESSAGE;
  }
  return raw || fallback;
}

export function getErrorMessage(error: unknown, fallback = "Something went wrong"): string {
  if (error instanceof Error && error.message === "{}") return fallback;
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return fallback;
}
