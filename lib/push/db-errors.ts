import { isMissingRpcError } from "@/lib/postgrest-errors";

/** Migration 00121 not applied: the RPC or the table does not exist. Codes only, never message text. */
export function isPushUnavailableError(error: unknown): boolean {
  if (isMissingRpcError(error)) return true;
  if (!error || typeof error !== "object") return false;
  const { code } = error as { code?: unknown };
  return code === "42P01" || code === "PGRST205";
}
