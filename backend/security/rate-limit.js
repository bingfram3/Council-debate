function createRateLimiter({ limit = 300, windowMs = 60000 } = {}) {
  const entries = new Map();
  return function rateLimit(request, reply) {
    const now = Date.now();
    const key = request.ip || request.headers['x-forwarded-for'] || 'local';
    const entry = entries.get(key);
    if (!entry || now >= entry.resetAt) {
      entries.set(key, { count: 1, resetAt: now + windowMs });
      reply.header('x-ratelimit-limit', String(limit));
      reply.header('x-ratelimit-remaining', String(limit - 1));
      return true;
    }
    entry.count += 1;
    reply.header('x-ratelimit-limit', String(limit));
    reply.header('x-ratelimit-remaining', String(Math.max(0, limit - entry.count)));
    if (entry.count > limit) {
      reply.code(429).send({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many local requests. Try again shortly.'
        }
      });
      return false;
    }
    return true;
  };
}

module.exports = { createRateLimiter };
