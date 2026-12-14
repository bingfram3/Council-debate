const crypto = require('node:crypto');

function createLocalAccess(host, port) {
  const token = crypto.randomBytes(32).toString('hex');
  const allowedHosts = new Set([`${host}:${port}`, `localhost:${port}`, `127.0.0.1:${port}`]);
  const allowedOrigins = new Set([
    `http://${host}:${port}`,
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`
  ]);

  function validateRequest(request, reply) {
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

  return { token, validateRequest, allowedOrigins };
}

module.exports = { createLocalAccess };
