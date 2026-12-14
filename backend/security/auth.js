const crypto = require('node:crypto');

function createAuth() {
  const validTokens = new Set();

  function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  function generateToken() {
    const token = crypto.randomBytes(32).toString('hex');
    validTokens.add(hashToken(token));
    return token;
  }

  function validateToken(token) {
    if (!token) return false;
    return validTokens.has(hashToken(token));
  }

  function revokeToken(token) {
    if (!token) return false;
    return validTokens.delete(hashToken(token));
  }

  function revokeAll() {
    validTokens.clear();
  }

  return {
    generateToken,
    validateToken,
    revokeToken,
    revokeAll
  };
}

// Session-based authentication for production
async function createSessionAuth(db) {
  const SESSION_COOKIE_NAME = 'council_session';
  const CSRF_COOKIE_NAME = 'council_csrf';
  const SESSION_TTL = 24 * 60 * 60 * 1000; // 24 hours

  function generateSessionId() {
    return crypto.randomBytes(32).toString('hex');
  }

  function generateCsrfToken() {
    return crypto.randomBytes(32).toString('hex');
  }

  async function createSession(userId = 'council_user') {
    const sessionId = generateSessionId();
    const csrfToken = generateCsrfToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL).toISOString();
    
    await db.run(`
      INSERT INTO sessions (id, user_id, csrf_token, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `, sessionId, userId, crypto.createHash('sha256').update(csrfToken).digest('hex'), expiresAt, new Date().toISOString());
    
    return { sessionId, csrfToken };
  }

  async function validateSession(sessionId) {
    if (!sessionId) return null;
    const session = await db.get(`
      SELECT id, user_id, csrf_token, expires_at FROM sessions 
      WHERE id = ? AND expires_at > ?
    `, sessionId, new Date().toISOString());
    return session;
  }

  async function validateCsrfToken(sessionId, csrfToken) {
    if (!sessionId || !csrfToken) return false;
    const session = await db.get(`
      SELECT csrf_token FROM sessions WHERE id = ? AND expires_at > ?
    `, sessionId, new Date().toISOString());
    if (!session) return false;
    return session.csrf_token === crypto.createHash('sha256').update(csrfToken).digest('hex');
  }

  async function revokeSession(sessionId) {
    if (!sessionId) return false;
    await db.run('DELETE FROM sessions WHERE id = ?', sessionId);
    return true;
  }

  async function revokeAllSessions(userId) {
    await db.run('DELETE FROM sessions WHERE user_id = ?', userId);
  }

  function getCookieOptions() {
    return {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: SESSION_TTL,
      path: '/'
    };
  }

  function setSessionCookie(response, sessionId, csrfToken) {
    const options = getCookieOptions();
    response.setCookie(SESSION_COOKIE_NAME, sessionId, options);
    response.setCookie(CSRF_COOKIE_NAME, csrfToken, { ...options, httpOnly: false });
  }

  function clearSessionCookies(response) {
    const options = { ...getCookieOptions(), maxAge: 0 };
    response.clearCookie(SESSION_COOKIE_NAME, options);
    response.clearCookie(CSRF_COOKIE_NAME, { ...options, httpOnly: false });
  }

  async function authMiddleware(request, reply) {
    const sessionId = request.cookies?.[SESSION_COOKIE_NAME];
    const session = await validateSession(sessionId);
    
    if (!session) {
      reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return false;
    }
    
    request.session = session;
    return true;
  }

  async function csrfMiddleware(request, reply) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
    
    const sessionId = request.cookies?.[SESSION_COOKIE_NAME];
    const csrfToken = request.headers['x-csrf-token'] || request.body?._csrf;
    
    if (!await validateCsrfToken(sessionId, csrfToken)) {
      reply.code(403).send({ error: { code: 'CSRF_INVALID', message: 'Invalid CSRF token' } });
      return false;
    }
    
    return true;
  }

  return {
    createSession,
    validateSession,
    validateCsrfToken,
    revokeSession,
    revokeAllSessions,
    setSessionCookie,
    clearSessionCookies,
    authMiddleware,
    csrfMiddleware,
    getCookieOptions
  };
}

module.exports = { createAuth, createSessionAuth };