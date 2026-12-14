const crypto = require('node:crypto');

function createLocalAccess(host, port) {
  const isProduction = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  const token = crypto.randomBytes(32).toString('hex');

  const allowedHosts = new Set([`${host}:${port}`, `localhost:${port}`, `127.0.0.1:${port}`]);
  const allowedOrigins = new Set([
    `http://${host}:${port}`,
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`
  ]);

  if (isProduction) {
    const vercelUrl = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null;
    const customDomain = process.env.COUNCIL_CUSTOM_DOMAIN;
    if (vercelUrl) {
      allowedHosts.add(new URL(vercelUrl).host);
      allowedOrigins.add(vercelUrl);
    }
    if (customDomain) {
      allowedHosts.add(customDomain);
      allowedOrigins.add(`https://${customDomain}`);
    }
  }

  function validateRequest(request, reply) {
    if (isProduction) {
      const hostHeader = request.headers.host;
      const origin = request.headers.origin;

      if (hostHeader && !allowedHosts.has(hostHeader)) {
        const forwardedHost = request.headers['x-forwarded-host'];
        if (forwardedHost && allowedHosts.has(forwardedHost)) {
        } else {
          reply.code(403).send({ error: { code: 'INVALID_HOST', message: 'Invalid Host header.' } });
          return false;
        }
      }

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        if (origin && !allowedOrigins.has(origin)) {
          reply.code(403).send({ error: { code: 'INVALID_ORIGIN', message: 'Invalid Origin.' } });
          return false;
        }
      }

      // In production, require authentication for all non-GET/HEAD requests
      // For GET/HEAD, allow unauthenticated access for health checks and public endpoints
      const authHeader = request.headers.authorization;
      const hasBearer = authHeader?.startsWith('Bearer ');
      const hasCouncilToken = !!request.headers['x-council-token'];

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        // Require authentication for mutating requests
        if (hasBearer) {
          const token = authHeader.slice(7);
          if (!validateProductionToken(token)) {
            reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Invalid authentication token.' } });
            return false;
          }
        } else if (hasCouncilToken) {
          if (!validateProductionToken(request.headers['x-council-token'])) {
            reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Invalid authentication token.' } });
            return false;
          }
        } else {
          // No authentication provided for mutating request
          reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Authentication required. Provide Bearer token or X-Council-Token header.' } });
          return false;
        }
      } else {
        // For GET/HEAD, validate token if provided but don't require it
        if (hasBearer) {
          const token = authHeader.slice(7);
          if (!validateProductionToken(token)) {
            reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Invalid authentication token.' } });
            return false;
          }
        } else if (hasCouncilToken) {
          if (!validateProductionToken(request.headers['x-council-token'])) {
            reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Invalid authentication token.' } });
            return false;
          }
        }
      }
      return true;
    }

    // Local development mode
    const hostHeader = request.headers.host;
    if (!hostHeader || !allowedHosts.has(hostHeader)) {
      reply.code(403).send({ error: { code: 'INVALID_HOST', message: 'Invalid local Host header.' } });
      return false;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const origin = request.headers.origin;
      const requestToken = request.headers['x-council-token'];
      if (origin && !allowedOrigins.has(origin)) {
        reply.code(403).send({ error: { code: 'INVALID_ORIGIN', message: 'Invalid local Origin.' } });
        return false;
      }
      if (!origin && requestToken !== token) {
        reply.code(403).send({ error: { code: 'INVALID_REQUEST_TOKEN', message: 'Invalid local request token.' } });
        return false;
      }
      if (origin && requestToken !== token) {
        reply.code(403).send({ error: { code: 'INVALID_REQUEST_TOKEN', message: 'Invalid local request token.' } });
        return false;
      }
    }
    return true;
  }

  function validateProductionToken(token) {
    const validTokens = getValidTokens();
    return validTokens.has(crypto.createHash('sha256').update(token).digest('hex'));
  }

  function getValidTokens() {
    const tokenEnv = process.env.COUNCIL_API_TOKENS;
    if (!tokenEnv) return new Set([crypto.createHash('sha256').update(token).digest('hex')]);
    return new Set(tokenEnv.split(',').map(t => crypto.createHash('sha256').update(t.trim()).digest('hex')));
  }

  return { token, validateRequest, allowedOrigins, isProduction };
}

module.exports = { createLocalAccess };