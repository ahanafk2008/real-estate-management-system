const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Creates a fetch wrapper with a bounded request timeout so stalled upstream
 * Supabase Auth / PostgREST connections fail fast instead of hanging requests.
 * Uses AbortController + setTimeout for maximum compatibility (AbortSignal.timeout()
 * can be unreliable in some edge runtimes).
 */
export function createTimeoutFetch(timeoutMs = DEFAULT_TIMEOUT_MS): typeof fetch {
  return (input, init) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    
    const signal = init?.signal
      ? (() => {
          const anySignal = AbortSignal.any([init.signal!, controller.signal]);
          return anySignal;
        })()
      : controller.signal;

    return fetch(input, { ...init, signal })
      .finally(() => clearTimeout(timeoutId));
  };
}
