import {
  backoffCeilingMs,
  nextBackoffMs,
  shouldRetry,
  BackoffPolicy,
} from "./backoff";

const policy: BackoffPolicy = {
  baseMs: 1000,
  maxDelayMs: 3_600_000,
  maxAttempts: 8,
};

describe("backoff", () => {
  it("doubles the ceiling per attempt (exponential)", () => {
    expect(backoffCeilingMs(1, policy)).toBe(1000);
    expect(backoffCeilingMs(2, policy)).toBe(2000);
    expect(backoffCeilingMs(3, policy)).toBe(4000);
    expect(backoffCeilingMs(4, policy)).toBe(8000);
    expect(backoffCeilingMs(7, policy)).toBe(64000);
  });

  it("caps the ceiling at maxDelayMs", () => {
    // 2^30 * 1s would be enormous; must clamp.
    expect(backoffCeilingMs(30, policy)).toBe(policy.maxDelayMs);
  });

  it("applies full jitter within [0, ceiling)", () => {
    const rngs = [0, 0.25, 0.5, 0.999];
    for (const r of rngs) {
      const d = nextBackoffMs(3, policy, () => r);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThan(backoffCeilingMs(3, policy));
    }
  });

  it("jitter of 0 yields 0 delay; near-1 yields near-ceiling", () => {
    expect(nextBackoffMs(3, policy, () => 0)).toBe(0);
    expect(nextBackoffMs(3, policy, () => 0.999)).toBe(3996);
  });

  it("stops retrying at maxAttempts", () => {
    expect(shouldRetry(1, policy)).toBe(true);
    expect(shouldRetry(7, policy)).toBe(true);
    expect(shouldRetry(8, policy)).toBe(false);
    expect(shouldRetry(9, policy)).toBe(false);
  });
});
