/**
 * Best-effort sliding-window rate limiter.
 *
 * State lives in the Worker isolate's memory, so limits apply per isolate
 * rather than globally across Cloudflare's network. That is enough to blunt
 * casual spam and room-code guessing from a single source; for a hard global
 * limit, add a Cloudflare WAF rate-limiting rule in front of /api/* as well.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  /** Records a hit for `key`; returns false when the limit is exceeded. */
  allow(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter(at => at > cutoff);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    // Opportunistically drop stale keys so the map cannot grow unbounded.
    if (this.hits.size > 10_000) {
      for (const [candidate, times] of this.hits) {
        if (times.every(at => at <= cutoff)) this.hits.delete(candidate);
      }
    }
    return true;
  }
}
