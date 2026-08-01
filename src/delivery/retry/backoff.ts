// Exponential backoff with full jitter: delay = random(0, min(base·2^(n-1), max)).
// Full jitter (not equal) so a thundering fan-out doesn't retry in lockstep.
// `attemptNumber` is the attempt that just failed (1-based). Defaults + rationale
// live in DECISIONS.md.
export interface BackoffPolicy {
  baseMs: number;
  maxDelayMs: number;
  maxAttempts: number;
}

// Deterministic ceiling before jitter (also handy in tests).
export function backoffCeilingMs(
  attemptNumber: number,
  policy: BackoffPolicy,
): number {
  const raw = policy.baseMs * 2 ** (attemptNumber - 1);
  return Math.min(raw, policy.maxDelayMs);
}

// `rng` is injectable so tests can be deterministic.
export function nextBackoffMs(
  attemptNumber: number,
  policy: BackoffPolicy,
  rng: () => number = Math.random,
): number {
  const ceiling = backoffCeilingMs(attemptNumber, policy);
  return Math.floor(rng() * ceiling);
}

export function shouldRetry(
  attemptNumber: number,
  policy: BackoffPolicy,
): boolean {
  return attemptNumber < policy.maxAttempts;
}
