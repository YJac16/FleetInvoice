export class SessionTimeoutError extends Error {
  constructor(what: string) {
    super(`SESSION_TIMEOUT: ${what} did not respond in time`);
    this.name = "SessionTimeoutError";
  }
}

export const SESSION_CALL_TIMEOUT_MS = 8000;

/** Rejects with SessionTimeoutError if `work` takes longer than `ms`. Never signs anyone out. */
export function withTimeout<T>(work: PromiseLike<T>, what: string, ms = SESSION_CALL_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SessionTimeoutError(what)), ms);
  });
  return Promise.race([Promise.resolve(work), timeout]).finally(() => clearTimeout(timer));
}
