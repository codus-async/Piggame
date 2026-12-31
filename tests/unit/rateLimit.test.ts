import { describe, expect, it } from 'vitest';
import { SlidingWindowRateLimiter } from '../../worker/rateLimit';

describe('SlidingWindowRateLimiter', () => {
  it('allows up to the limit, then rejects until the window slides', () => {
    const limiter = new SlidingWindowRateLimiter(3, 60_000);
    const start = 1_000_000;

    expect(limiter.allow('1.2.3.4', start)).toBe(true);
    expect(limiter.allow('1.2.3.4', start + 1_000)).toBe(true);
    expect(limiter.allow('1.2.3.4', start + 2_000)).toBe(true);
    expect(limiter.allow('1.2.3.4', start + 3_000)).toBe(false);

    // Other keys are unaffected.
    expect(limiter.allow('5.6.7.8', start + 3_000)).toBe(true);

    // Once the oldest hit leaves the window, requests pass again.
    expect(limiter.allow('1.2.3.4', start + 60_001)).toBe(true);
  });
});
