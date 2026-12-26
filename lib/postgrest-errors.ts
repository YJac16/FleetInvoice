/**
 * PostgREST / Postgres "function does not exist": the migration that adds an
 * RPC is not applied (yet, or any more). Matches the error codes only, never
 * message text, so an unrelated error that merely mentions a function is not
 * treated as "missing".
 */
export function isMissingRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code } = error as { code?: unknown };
  return code === "PGRST202" || code === "42883";
}

/** A column does not exist (migration not applied): Postgres 42703, or PostgREST schema-cache PGRST204. Codes only. */
export function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code } = error as { code?: unknown };
  return code === "42703" || code === "PGRST204";
}
