export const TEST_PUSH_INTERVAL_MS = 10_000;

const last = new Map<string, number>();

/** One test push per user per 10 s (per-instance, best effort). Returns true when the call is allowed. */
export function allowTestPush(userId: string, now = Date.now()): boolean {
  const prev = last.get(userId);
  if (prev !== undefined && now - prev < TEST_PUSH_INTERVAL_MS) return false;
  last.set(userId, now);
  if (last.size > 1000) {
    for (const [k, t] of last) if (now - t >= TEST_PUSH_INTERVAL_MS) last.delete(k);
  }
  return true;
}

export function resetTestPushLimit() {
  last.clear();
}
