const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Creates a fetch wrapper with a bounded request timeout so stalled upstream
 * Supabase Auth / PostgREST connections fail fast instead of hanging requests.
 */
export function createTimeoutFetch(timeoutMs = DEFAULT_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;
    return fetch(input, { ...init, signal });
  };
}
