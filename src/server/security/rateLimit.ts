import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

// Periodic cleanup so long-lived API processes never leak memory
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
}, 60_000).unref();

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; remaining: number; resetEpochSec: number; retryAfterSec: number } {
  const now = Date.now();
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowMs;
    buckets.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      resetEpochSec: Math.ceil(resetAt / 1000),
      retryAfterSec: 0,
    };
  }

  existing.count += 1;
  const allowed = existing.count <= limit;
  const remaining = Math.max(0, limit - existing.count);
  const retryAfterSec = allowed ? 0 : Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  return {
    allowed,
    remaining,
    resetEpochSec: Math.ceil(existing.resetAt / 1000),
    retryAfterSec,
  };
}

export function createRateLimitMiddleware(options: {
  prefix: string;
  limit: number;
  windowMs: number;
  keyFn?: (req: Request) => string;
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const subject = options.keyFn ? options.keyFn(req) : req.ip || 'unknown';
    const result = checkRateLimit(`${options.prefix}:${subject}`, options.limit, options.windowMs);

    res.setHeader('X-RateLimit-Limit', String(options.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(result.resetEpochSec));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      return res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please slow down and retry after the reset window.',
          request_id: (req as Request & { requestId?: string }).requestId || 'req_rate_limited',
        },
      });
    }
    next();
  };
}

export function clearRateLimitsForTests(): void {
  buckets.clear();
}
